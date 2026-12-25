import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/plan/route";
import { GET as getMe } from "@/app/api/me/route";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { jsonResponse } from "./helpers";

const SECRET = "k".repeat(48);
const SUPABASE = "https://example.supabase.co";
const ME = "3f2b8c1e-9a4d-4c2b-8e7f-1a2b3c4d5e6f";
const VICTIM = "11111111-1111-4111-8111-111111111111";
const TZ = "Asia/Kolkata";

let calls: { url: URL; init: RequestInit }[];
let loadRows: unknown[];
let failWrites = false;

beforeEach(() => {
  // 10:00 on Friday 2026-12-25 in India; 04:30 UTC.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T04:30:00Z"));
  vi.stubEnv("SUPABASE_URL", SUPABASE);
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_FAKEFAKEFAKEFAKEFAKE");
  vi.stubEnv("SESSION_SECRET", SECRET);
  calls = [];
  failWrites = false;
  loadRows = [
    { timezone: TZ, health_consent: false, memories: [], gym_visits: [], daily_plans: [] },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      calls.push({ url, init });
      if (url.searchParams.has("select")) return jsonResponse(loadRows);
      if (failWrites && init.method !== "GET") return new Response("down", { status: 503 });
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const cookie = (id = ME, secret = SECRET) => `${SESSION_COOKIE}=${createSessionToken(secret, id)}`;
const req = (change: object, c: string | undefined = cookie(), timeZone = TZ) =>
  new Request("http://x/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}) },
    body: JSON.stringify({ timeZone, change }),
  });
const writes = () =>
  calls.filter((c) => c.init.method !== "GET" && !c.url.pathname.endsWith("/profiles"));

describe("POST /api/plan", () => {
  it("sets a workout plan for today, scoped to the session", async () => {
    const res = await POST(
      req({ action: "plan", date: "2026-12-25", kind: "workout", focus: "Legs", time: "19:00" }),
    );
    expect(res.status).toBe(200);
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].url.pathname).toBe("/rest/v1/daily_plans");
    expect(JSON.parse(w[0].init.body as string)[0]).toMatchObject({
      profile_id: ME,
      plan_date: "2026-12-25",
      kind: "workout",
      focus: "Legs",
      plan_time: "19:00",
    });
    expect((await res.json()).habit.today).toBe("2026-12-25");
  });

  it("reschedules by sending the same date again (upsert)", async () => {
    await POST(req({ action: "plan", date: "2026-12-25", kind: "workout", time: "19:00" }));
    await POST(req({ action: "plan", date: "2026-12-25", kind: "workout", time: "07:00" }));
    const w = writes();
    expect(w).toHaveLength(2);
    expect(w.every((c) => c.url.searchParams.get("on_conflict") === "profile_id,plan_date")).toBe(
      true,
    );
    expect(JSON.parse(w[1].init.body as string)[0].plan_time).toBe("07:00");
  });

  it("a rest day drops focus and time", async () => {
    await POST(
      req({
        action: "plan",
        date: "2026-12-26",
        kind: "rest",
        focus: "Legs",
        time: "19:00",
      }),
    );
    expect(JSON.parse(writes()[0].init.body as string)[0]).toMatchObject({
      kind: "rest",
      focus: null,
      plan_time: null,
    });
  });

  it("checks in for today and yesterday, and undoes a check-in", async () => {
    expect((await POST(req({ action: "check-in", date: "2026-12-25" }))).status).toBe(200);
    expect((await POST(req({ action: "check-in", date: "2026-12-24" }))).status).toBe(200);
    expect((await POST(req({ action: "undo-check-in", date: "2026-12-25" }))).status).toBe(200);
    const w = writes();
    expect(w.map((c) => [c.init.method, c.url.pathname])).toEqual([
      ["POST", "/rest/v1/gym_visits"],
      ["POST", "/rest/v1/gym_visits"],
      ["DELETE", "/rest/v1/gym_visits"],
    ]);
    expect(w[2].url.searchParams.get("profile_id")).toBe(`eq.${ME}`);
  });

  it.each([
    ["a plan in the past", { action: "plan", date: "2026-12-24", kind: "workout" }],
    ["a plan more than 6 days ahead", { action: "plan", date: "2027-01-01", kind: "workout" }],
    ["a check-in two days ago", { action: "check-in", date: "2026-12-23" }],
    ["a check-in tomorrow", { action: "check-in", date: "2026-12-26" }],
  ])("refuses %s", async (_n, change) => {
    const res = await POST(req(change));
    expect(res.status).toBe(400);
    expect(writes()).toHaveLength(0);
  });

  it("uses the user's timezone for date windows", async () => {
    // 04:30 UTC is still Dec 24 in Los Angeles, so Dec 25 is "tomorrow" there.
    const res = await POST(
      req({ action: "check-in", date: "2026-12-25" }, cookie(), "America/Los_Angeles"),
    );
    expect(res.status).toBe(400);
    const ok = await POST(
      req({ action: "check-in", date: "2026-12-24" }, cookie(), "America/Los_Angeles"),
    );
    expect(ok.status).toBe(200);
  });

  it.each([
    ["bad time", { action: "plan", date: "2026-12-25", kind: "workout", time: "25:00" }],
    ["long focus", { action: "plan", date: "2026-12-25", kind: "workout", focus: "x".repeat(41) }],
    ["bad kind", { action: "plan", date: "2026-12-25", kind: "nap" }],
    ["unknown action", { action: "delete-everything" }],
    ["bad date", { action: "check-in", date: "25/12/2026" }],
  ])("rejects %s", async (_n, change) => {
    expect((await POST(req(change))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid timezone", async () => {
    expect(
      (await POST(req({ action: "check-in", date: "2026-12-25" }, cookie(), "Mars/Base"))).status,
    ).toBe(400);
  });

  it("a forged cookie cannot write to someone else's profile", async () => {
    const forged = `${SESSION_COOKIE}=${VICTIM}.${createSessionToken(SECRET, ME).split(".")[1]}`;
    const res = await POST(req({ action: "check-in", date: "2026-12-25" }, forged));
    const fresh = (res.headers.get("set-cookie") ?? "").split("=")[1].split(".")[0];
    expect(fresh).not.toBe(VICTIM);
    for (const c of calls) {
      const filter = c.url.searchParams.get("profile_id") ?? c.url.searchParams.get("id");
      if (filter) expect(filter).not.toContain(VICTIM);
      if (c.init.body) expect(String(c.init.body)).not.toContain(VICTIM);
    }
  });

  it("a first-time visitor gets a session cookie", async () => {
    const res = await POST(req({ action: "plan", date: "2026-12-25", kind: "rest" }, ""));
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("reports a database failure instead of pretending to save", async () => {
    failWrites = true;
    expect((await POST(req({ action: "check-in", date: "2026-12-25" }))).status).toBe(503);
  });

  it("returns 503 when Supabase is not configured", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    expect((await POST(req({ action: "check-in", date: "2026-12-25" }))).status).toBe(503);
  });
});

describe("GET /api/me habit", () => {
  it("returns the week strip, streak with rest days, plans and follow-up", async () => {
    loadRows = [
      {
        timezone: TZ,
        health_consent: false,
        memories: [],
        gym_visits: [{ visit_date: "2026-12-23" }],
        daily_plans: [
          { plan_date: "2026-12-24", kind: "rest", focus: null, plan_time: null },
          { plan_date: "2026-12-25", kind: "workout", focus: "Legs", plan_time: "19:00:00" },
        ],
      },
    ];
    const res = await getMe(
      new Request(`http://x/api/me?tz=${TZ}`, { headers: { cookie: cookie() } }),
    );
    const { habit } = await res.json();
    expect(habit.week).toHaveLength(7);
    expect(habit.week.at(-1)).toMatchObject({
      date: "2026-12-25",
      status: "planned",
      isToday: true,
    });
    expect(habit.week.at(-2).status).toBe("rest");
    expect(habit.streak).toBe(2);
    expect(habit.todayPlan).toMatchObject({ focus: "Legs", time: "19:00" });
    expect(habit.followUp).toMatchObject({ kind: "today-planned", overdue: false });
  });
});
