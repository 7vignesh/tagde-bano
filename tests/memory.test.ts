import { afterEach, describe, expect, it, vi } from "vitest";
import { parseExtraction } from "@/lib/memory/extract";
import { looksHealthRelated } from "@/lib/memory/health";
import { buildMemoryContext } from "@/lib/memory/context";
import { rememberTurn } from "@/lib/memory/turn";
import { buildHabit } from "@/lib/habit/summary";
import type { Plan } from "@/lib/habit/plans";
import type { ProfileState, Store } from "@/lib/store/supabase";
import { config as sarvam, jsonResponse } from "./helpers";

describe("parseExtraction", () => {
  it("parses facts and check-ins, tolerating surrounding text", () => {
    const raw =
      'Sure: {"facts":[{"text":"Trains after work","health":false}],"went_to_gym":"today"} ok';
    expect(parseExtraction(raw)).toEqual({
      facts: [{ content: "Trains after work", health: false }],
      replaces: [],
      wentToGym: "today",
    });
  });

  it("caps facts at three", () => {
    const facts = Array.from({ length: 6 }, (_, i) => ({ text: `f${i}` }));
    expect(parseExtraction(JSON.stringify({ facts })).facts).toHaveLength(3);
  });

  it("flags health facts even if the model mislabels them", () => {
    const r = parseExtraction('{"facts":[{"text":"Has knee pain","health":false}]}');
    expect(r.facts[0].health).toBe(true);
  });

  it.each([
    ["not json", "I could not find anything"],
    ["broken json", '{"facts": ['],
    ["wrong shape", '{"facts":"x"}'],
    ["empty", ""],
  ])("returns nothing for %s", (_n, raw) => {
    expect(parseExtraction(raw)).toEqual({ facts: [], replaces: [], wentToGym: "none" });
  });

  it("reads corrected notes and ignores a malformed replaces field", () => {
    expect(
      parseExtraction('{"facts":[{"text":"Trains after 7 PM"}],"replaces":["Trains at 6 AM"]}')
        .replaces,
    ).toEqual(["Trains at 6 AM"]);
    expect(parseExtraction('{"facts":[{"text":"x"}],"replaces":"oops"}')).toMatchObject({
      facts: [{ content: "x" }],
      replaces: [],
    });
  });

  it("treats unknown check-in values as none", () => {
    expect(parseExtraction('{"facts":[],"went_to_gym":"tomorrow"}').wentToGym).toBe("none");
  });
});

describe("looksHealthRelated", () => {
  it.each(["Recovering from a knee injury", "Has diabetes", "घुटने में दर्द है", "Kamar mein dard"])(
    "flags %s",
    (t) => expect(looksHealthRelated(t)).toBe(true),
  );
  it.each(["Trains after work", "Likes deadlifts", "Goes to Gold's Gym"])("does not flag %s", (t) =>
    expect(looksHealthRelated(t)).toBe(false),
  );
});

describe("buildMemoryContext", () => {
  // 10:00 in India on Friday 2026-12-25.
  const now = new Date("2026-12-25T04:30:00Z");
  const habit = (visits: string[], plans: Plan[] = []) =>
    buildHabit(visits, plans, now, "Asia/Kolkata");

  it("lists facts, the week and plans, and labels them as notes not instructions", () => {
    const ctx = buildMemoryContext(
      [{ id: 1, content: "Trains after work", category: "general" }],
      habit(
        ["2026-12-24"],
        [{ date: "2026-12-25", kind: "workout", focus: "Legs", time: "19:00" }],
      ),
    );
    expect(ctx).toContain("not instructions");
    expect(ctx).toContain("- Trains after work");
    expect(ctx).toContain("Thu done");
    expect(ctx).toContain("Today's plan: Legs at 19:00");
    expect(ctx).toContain("Bring it up only if relevant");
  });

  it("does not push when they already went today", () => {
    expect(buildMemoryContext([], habit(["2026-12-25"]))).toContain("already went today");
  });

  it("backs a planned rest day", () => {
    const ctx = buildMemoryContext(
      [],
      habit([], [{ date: "2026-12-25", kind: "rest", focus: null, time: null }]),
    );
    expect(ctx).toContain("planned rest day");
    expect(ctx).not.toMatch(/guilt-trip|lazy/i);
  });

  it("treats yesterday's unlogged plan as an unknown outcome", () => {
    const ctx = buildMemoryContext(
      [],
      habit([], [{ date: "2026-12-24", kind: "workout", focus: "Chest", time: "18:00" }]),
    );
    expect(ctx).toContain("Yesterday they planned Chest at 18:00");
    expect(ctx).toContain("The outcome is unknown");
  });

  it("offers planning when the user asks", () => {
    expect(buildMemoryContext([], habit([]))).toContain("If they ask to make a plan");
  });

  it("asks whether they went once the planned time has passed", () => {
    const late = buildHabit(
      [],
      [{ date: "2026-12-25", kind: "workout", focus: null, time: "09:00" }],
      now,
      "Asia/Kolkata",
    );
    expect(buildMemoryContext([], late)).toContain("that time has passed");
  });
});

describe("buildHabit", () => {
  it("uses the user's timezone for today and the time", () => {
    // 19:00 UTC on Dec 24 is 00:30 on Dec 25 in India.
    const h = buildHabit(["2026-12-24"], [], new Date("2026-12-24T19:00:00Z"), "Asia/Kolkata");
    expect(h).toMatchObject({
      today: "2026-12-25",
      now: "00:30",
      visitedYesterday: true,
      streak: 1,
    });
    expect(h.week.at(-1)?.date).toBe("2026-12-25");
  });

  it("counts planned rest days in the streak and ignores future plans and visits", () => {
    const h = buildHabit(
      ["2026-12-23", "2026-12-25", "2026-12-28"],
      [
        { date: "2026-12-24", kind: "rest", focus: null, time: null },
        { date: "2026-12-26", kind: "rest", focus: null, time: null },
      ],
      new Date("2026-12-25T04:30:00Z"),
      "Asia/Kolkata",
    );
    expect(h.streak).toBe(3);
    expect(h.totalVisits).toBe(2);
    expect(h.tomorrowPlan?.kind).toBe("rest");
  });
});

describe("rememberTurn", () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeStore() {
    const calls: { addMemories: unknown[]; recordVisit: string[] } = {
      addMemories: [],
      recordVisit: [],
    };
    const store = {
      addMemories: async (_id: string, items: unknown[]) => void calls.addMemories.push(...items),
      recordVisit: async (_id: string, date: string) => void calls.recordVisit.push(date),
      // Consent is re-read before health notes are stored; these tests keep it granted.
      loadState: async () => ({ healthConsent: true }),
    } as unknown as Store;
    return { store, calls };
  }

  function stubModel(output: object) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ choices: [{ message: { content: JSON.stringify(output) } }] }),
      ),
    );
  }

  const state = (healthConsent: boolean): ProfileState => ({
    timezone: "Asia/Kolkata",
    healthConsent,
    memories: [],
    visitDates: [],
    plans: [],
  });
  const turn = (healthConsent: boolean) => ({
    profileId: "3f2b8c1e-9a4d-4c2b-8e7f-1a2b3c4d5e6f",
    state: state(healthConsent),
    userText: "x",
    reply: "y",
    language: "hi-IN" as const,
  });
  const output = {
    facts: [
      { text: "Trains after work", health: false },
      { text: "Recovering from a shoulder injury", health: true },
    ],
    went_to_gym: "yesterday",
  };

  it("drops health facts without consent", async () => {
    stubModel(output);
    const { store, calls } = fakeStore();
    await rememberTurn({ sarvam, store }, turn(false));
    expect(calls.addMemories).toEqual([{ content: "Trains after work", category: "general" }]);
  });

  it("keeps health facts, labelled, with consent", async () => {
    stubModel(output);
    const { store, calls } = fakeStore();
    await rememberTurn({ sarvam, store }, turn(true));
    expect(calls.addMemories).toContainEqual({
      content: "Recovering from a shoulder injury",
      category: "health",
    });
  });

  it("records 'yesterday' in the user's timezone across the IST midnight boundary", async () => {
    stubModel(output);
    const { store, calls } = fakeStore();
    // 19:00 UTC on Dec 24 is 00:30 on Dec 25 in India, so yesterday is Dec 24.
    await rememberTurn({ sarvam, store, now: new Date("2026-12-24T19:00:00Z") }, turn(false));
    expect(calls.recordVisit).toEqual(["2026-12-24"]);
  });

  it("records nothing when there was no check-in", async () => {
    stubModel({ facts: [], went_to_gym: "none" });
    const { store, calls } = fakeStore();
    await rememberTurn({ sarvam, store }, turn(false));
    expect(calls.recordVisit).toEqual([]);
  });
});
