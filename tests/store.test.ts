import { describe, expect, it } from "vitest";
import { createStore, StoreError } from "@/lib/store/supabase";
import type { StoreConfig } from "@/lib/config/server-env";
import { jsonResponse, mockFetch } from "./helpers";

const SECRET_KEY = "sb_secret_FAKEFAKEFAKEFAKEFAKE";
const config: StoreConfig = {
  supabaseUrl: "https://example.supabase.co",
  supabaseSecretKey: SECRET_KEY,
  sessionSecret: "x".repeat(48),
};
const ME = "3f2b8c1e-9a4d-4c2b-8e7f-1a2b3c4d5e6f";

const empty = () => new Response(null, { status: 204 });
const urlOf = (c: { url: string }) => new URL(c.url);

describe("store isolation", () => {
  it("scopes every read, update and delete to the caller's profile", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse([
        { timezone: "Asia/Kolkata", health_consent: false, memories: [], gym_visits: [] },
      ]),
    );
    const store = createStore(config, fetch);
    await store.loadState(ME);
    await store.setHealthConsent(ME, false);
    await store.clearMemories(ME);
    await store.deleteProfile(ME);

    for (const c of calls) {
      const u = urlOf(c);
      if (u.pathname.startsWith("/rest/v1/rpc/")) {
        expect(JSON.parse(c.init.body as string).p_profile_id).toBe(ME);
        continue;
      }
      const filter = u.pathname.endsWith("/profiles")
        ? u.searchParams.get("id")
        : u.searchParams.get("profile_id");
      expect(filter, `${c.init.method} ${u.pathname}`).toBe(`eq.${ME}`);
    }
    expect(calls.map((c) => `${c.init.method} ${urlOf(c).pathname}`)).toEqual([
      "GET /rest/v1/profiles",
      "POST /rest/v1/rpc/set_health_consent",
      "DELETE /rest/v1/memories",
      "DELETE /rest/v1/profiles",
    ]);
  });

  it("stamps the caller's id on every inserted row", async () => {
    const { fetch, calls } = mockFetch(empty);
    const store = createStore(config, fetch);
    await store.recordVisit(ME, "2026-12-25");
    const rows = calls.flatMap((c) => JSON.parse(c.init.body as string));
    expect(rows.every((r: { profile_id: string }) => r.profile_id === ME)).toBe(true);
    const save = mockFetch(() => jsonResponse("ok"));
    await createStore(config, save.fetch).saveMemories(ME, {
      replaceIds: [],
      facts: [{ content: "Likes deadlifts", category: "general" }],
    });
    expect(JSON.parse(save.calls[0].init.body as string).p_profile_id).toBe(ME);
  });

  it("refuses ids that are not UUIDs, so filters cannot be injected", async () => {
    const { fetch, calls } = mockFetch(empty);
    const store = createStore(config, fetch);
    await expect(store.deleteProfile("x,id.neq.0")).rejects.toBeInstanceOf(StoreError);
    await expect(store.loadState("")).rejects.toBeInstanceOf(StoreError);
    await expect(
      store.saveMemories("x,id.neq.0", { replaceIds: [1], facts: [] }),
    ).rejects.toBeInstanceOf(StoreError);
    await expect(store.setHealthConsent("", false)).rejects.toBeInstanceOf(StoreError);
    expect(calls).toHaveLength(0);
  });
});

describe("store requests", () => {
  it("authenticates with the apikey header only (no Bearer for sb_secret keys)", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).clearMemories(ME);
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.apikey).toBe(SECRET_KEY);
    expect(h.authorization ?? h.Authorization).toBeUndefined();
  });

  it("ignores duplicate gym visits on the same day", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).recordVisit(ME, "2026-12-25");
    expect(urlOf(calls[0]).searchParams.get("on_conflict")).toBe("profile_id,visit_date");
    expect((calls[0].init.headers as Record<string, string>).prefer).toContain("ignore-duplicates");
  });

  it("saves replacements and new notes in one database call", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse("ok"));
    const result = await createStore(config, fetch).saveMemories(ME, {
      replaceIds: [7, 7, -1, 1.5, 9],
      facts: [{ content: "a", category: "general" }],
    });
    expect(result).toBe("ok");
    expect(calls).toHaveLength(1);
    expect(urlOf(calls[0]).pathname).toBe("/rest/v1/rpc/save_memories");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      p_profile_id: ME,
      p_replace_ids: [7, 9],
      p_facts: [{ content: "a", category: "general" }],
    });
  });

  it("makes no request when there is nothing to remember", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).saveMemories(ME, { replaceIds: [], facts: [] });
    expect(calls).toHaveLength(0);
  });

  it("reports a deleted profile and rejects unexpected results", async () => {
    const missing = mockFetch(() => jsonResponse("missing"));
    const facts = [{ content: "a", category: "general" as const }];
    expect(
      await createStore(config, missing.fetch).saveMemories(ME, { replaceIds: [], facts }),
    ).toBe("missing");
    const odd = mockFetch(() => jsonResponse("deleted everything"));
    await expect(
      createStore(config, odd.fetch).saveMemories(ME, { replaceIds: [], facts }),
    ).rejects.toThrow();
  });

  it("a database error during a save surfaces as a StoreError without the key", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ message: `denied ${SECRET_KEY}` }, 403));
    const err = await createStore(config, fetch)
      .saveMemories(ME, { replaceIds: [1], facts: [] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(err.status).toBe(403);
    expect(err.message).not.toContain(SECRET_KEY);
  });

  it("changes consent and removes health notes in one database call", async () => {
    for (const consent of [false, true]) {
      const { fetch, calls } = mockFetch(() => jsonResponse(true));
      await createStore(config, fetch).setHealthConsent(ME, consent);
      expect(calls).toHaveLength(1);
      expect(urlOf(calls[0]).pathname).toBe("/rest/v1/rpc/set_health_consent");
      expect(JSON.parse(calls[0].init.body as string)).toEqual({
        p_profile_id: ME,
        p_consent: consent,
      });
    }
  });

  it("returns undefined for a profile that does not exist", async () => {
    const { fetch } = mockFetch(() => jsonResponse([]));
    expect(await createStore(config, fetch).loadState(ME)).toBeUndefined();
  });

  it("maps state and rejects malformed responses", async () => {
    const ok = mockFetch(() =>
      jsonResponse([
        {
          timezone: "Asia/Kolkata",
          health_consent: true,
          memories: [{ id: 1, content: "Gym at 7am", category: "general" }],
          gym_visits: [{ visit_date: "2026-12-25" }],
        },
      ]),
    );
    expect(await createStore(config, ok.fetch).loadState(ME)).toEqual({
      timezone: "Asia/Kolkata",
      healthConsent: true,
      memories: [{ id: 1, content: "Gym at 7am", category: "general" }],
      visitDates: ["2026-12-25"],
      plans: [],
    });
    const bad = mockFetch(() => jsonResponse([{ nope: 1 }]));
    await expect(createStore(config, bad.fetch).loadState(ME)).rejects.toBeInstanceOf(StoreError);
  });

  it("errors carry the status but never the key", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ message: `bad ${SECRET_KEY}` }, 401));
    const err = await createStore(config, fetch)
      .clearMemories(ME)
      .catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(err.status).toBe(401);
    expect(err.message).not.toContain(SECRET_KEY);
  });

  it("maps network failures", async () => {
    const fetch = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(createStore(config, fetch).clearMemories(ME)).rejects.toThrow(
      "Could not reach the database.",
    );
  });
});

describe("plans", () => {
  it("reschedules by upserting on (profile_id, plan_date), scoped to the caller", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).setPlan(ME, {
      date: "2026-12-26",
      kind: "workout",
      focus: "Legs",
      time: "19:00",
    });
    const u = urlOf(calls[0]);
    expect(u.pathname).toBe("/rest/v1/daily_plans");
    expect(u.searchParams.get("on_conflict")).toBe("profile_id,plan_date");
    expect((calls[0].init.headers as Record<string, string>).prefer).toContain("merge-duplicates");
    expect(JSON.parse(calls[0].init.body as string)[0]).toMatchObject({
      profile_id: ME,
      plan_date: "2026-12-26",
      kind: "workout",
      focus: "Legs",
      plan_time: "19:00",
    });
  });

  it("a rest day clears focus and time so the database check holds", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).setPlan(ME, {
      date: "2026-12-26",
      kind: "rest",
      focus: "Legs",
      time: "19:00",
    });
    expect(JSON.parse(calls[0].init.body as string)[0]).toMatchObject({
      kind: "rest",
      focus: null,
      plan_time: null,
    });
  });

  it("clearing a plan or undoing a visit deletes only the caller's row for that date", async () => {
    const { fetch, calls } = mockFetch(empty);
    const store = createStore(config, fetch);
    await store.clearPlan(ME, "2026-12-26");
    await store.removeVisit(ME, "2026-12-25");
    expect(calls.map((c) => [c.init.method, urlOf(c).pathname])).toEqual([
      ["DELETE", "/rest/v1/daily_plans"],
      ["DELETE", "/rest/v1/gym_visits"],
    ]);
    expect(urlOf(calls[0]).searchParams.get("profile_id")).toBe(`eq.${ME}`);
    expect(urlOf(calls[0]).searchParams.get("plan_date")).toBe("eq.2026-12-26");
    expect(urlOf(calls[1]).searchParams.get("profile_id")).toBe(`eq.${ME}`);
    expect(urlOf(calls[1]).searchParams.get("visit_date")).toBe("eq.2026-12-25");
  });

  it("loads plans with the state and trims Postgres seconds", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse([
        {
          timezone: "Asia/Kolkata",
          health_consent: false,
          memories: [],
          gym_visits: [],
          daily_plans: [
            { plan_date: "2026-12-26", kind: "workout", focus: "Legs", plan_time: "19:00:00" },
            { plan_date: "2026-12-27", kind: "rest", focus: null, plan_time: null },
          ],
        },
      ]),
    );
    const state = await createStore(config, fetch).loadState(ME);
    expect(state?.plans).toEqual([
      { date: "2026-12-26", kind: "workout", focus: "Legs", time: "19:00" },
      { date: "2026-12-27", kind: "rest", focus: null, time: null },
    ]);
    expect(urlOf(calls[0]).searchParams.get("select")).toContain("daily_plans(");
  });
});
