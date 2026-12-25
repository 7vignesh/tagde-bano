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
      const filter = u.pathname.endsWith("/profiles")
        ? u.searchParams.get("id")
        : u.searchParams.get("profile_id");
      expect(filter, `${c.init.method} ${u.pathname}`).toBe(`eq.${ME}`);
    }
    expect(calls.map((c) => `${c.init.method} ${urlOf(c).pathname}`)).toEqual([
      "GET /rest/v1/profiles",
      "PATCH /rest/v1/profiles",
      "DELETE /rest/v1/memories",
      "DELETE /rest/v1/memories",
      "DELETE /rest/v1/profiles",
    ]);
  });

  it("stamps the caller's id on every inserted row", async () => {
    const { fetch, calls } = mockFetch(empty);
    const store = createStore(config, fetch);
    await store.addMemories(ME, [
      { content: "Trains after work", category: "general" },
      { content: "Likes deadlifts", category: "general" },
    ]);
    await store.recordVisit(ME, "2026-12-25");
    const rows = calls.flatMap((c) => JSON.parse(c.init.body as string));
    expect(rows.every((r: { profile_id: string }) => r.profile_id === ME)).toBe(true);
  });

  it("refuses ids that are not UUIDs, so filters cannot be injected", async () => {
    const { fetch, calls } = mockFetch(empty);
    const store = createStore(config, fetch);
    await expect(store.deleteProfile("x,id.neq.0")).rejects.toBeInstanceOf(StoreError);
    await expect(store.loadState("")).rejects.toBeInstanceOf(StoreError);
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

  it("ignores duplicate memories", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).addMemories(ME, [{ content: "a", category: "general" }]);
    expect(urlOf(calls[0]).searchParams.get("on_conflict")).toBe("profile_id,content");
  });

  it("makes no request when there is nothing to remember", async () => {
    const { fetch, calls } = mockFetch(empty);
    await createStore(config, fetch).addMemories(ME, []);
    expect(calls).toHaveLength(0);
  });

  it("deletes health memories when consent is withdrawn, but not when granted", async () => {
    const off = mockFetch(empty);
    await createStore(config, off.fetch).setHealthConsent(ME, false);
    expect(off.calls).toHaveLength(2);
    expect(off.calls[1].init.method).toBe("DELETE");
    expect(urlOf(off.calls[1]).searchParams.get("category")).toBe("eq.health");

    const on = mockFetch(empty);
    await createStore(config, on.fetch).setHealthConsent(ME, true);
    expect(on.calls).toHaveLength(1);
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
