import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { FAKE_KEY, jsonResponse } from "./helpers";

// after() needs a Next.js request context; run the callback inline instead so tests can await it.
const pending: Promise<unknown>[] = [];
vi.mock("next/server", () => ({
  after: (fn: () => Promise<unknown>) => void pending.push(fn()),
}));

const { POST: chatRoute } = await import("@/app/api/chat/route");
const { GET: getMe, PATCH: patchMe, DELETE: deleteMe } = await import("@/app/api/me/route");
const { POST: replyRoute } = await import("@/app/api/reply/route");

const SESSION_SECRET = "k".repeat(48);
const SUPABASE = "https://example.supabase.co";
const ME = "3f2b8c1e-9a4d-4c2b-8e7f-1a2b3c4d5e6f";
const VICTIM = "11111111-1111-4111-8111-111111111111";

const state = {
  timezone: "Asia/Kolkata",
  health_consent: false,
  memories: [{ id: 1, content: "Trains after work", category: "general" }],
  gym_visits: [{ visit_date: "2026-12-24" }],
};

function req(method: string, body?: unknown, cookie?: string, url = "http://x/api") {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  return new Request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const cookieFor = (id: string, secret = SESSION_SECRET) =>
  `${SESSION_COOKIE}=${createSessionToken(secret, id)}`;
const chatBody = { language: "hi-IN", messages: [{ role: "user", content: "aaj gym gaya" }] };

let calls: { url: string; init: RequestInit }[];
let route: (url: URL, init: RequestInit) => Response;

beforeEach(() => {
  vi.stubEnv("SARVAM_API_KEY", FAKE_KEY);
  vi.stubEnv("SUPABASE_URL", SUPABASE);
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_FAKEFAKEFAKEFAKEFAKE");
  vi.stubEnv("SESSION_SECRET", SESSION_SECRET);
  calls = [];
  pending.length = 0;
  route = (url) => {
    if (url.hostname === "api.sarvam.ai") {
      return jsonResponse({
        choices: [{ message: { content: '{"facts":[],"went_to_gym":"none"}' } }],
      });
    }
    if (url.pathname === "/rest/v1/profiles" && url.search.includes("select=")) {
      return jsonResponse([state]);
    }
    return new Response(null, { status: 204 });
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      calls.push({ url: input, init });
      return route(new URL(input), init);
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const dbCalls = () => calls.filter((c) => c.url.startsWith(SUPABASE)).map((c) => new URL(c.url));
// Table requests filter in the URL; database functions take the profile id in the body.
const profileFilters = () =>
  calls
    .filter((c) => c.url.startsWith(SUPABASE))
    .map((c) => {
      const u = new URL(c.url);
      if (!u.pathname.startsWith("/rest/v1/rpc/"))
        return u.searchParams.get("id") ?? u.searchParams.get("profile_id");
      const id = JSON.parse(c.init.body as string).p_profile_id;
      return id ? `eq.${id}` : null;
    })
    .filter(Boolean);

describe("correcting remembered preferences", () => {
  it("updates only the signed profile's selected note", async () => {
    const response = await patchMe(
      req("PATCH", { memoryId: 1, content: "Trains at 7pm" }, cookieFor(ME)),
    );
    expect(response.status).toBe(200);
    const update = calls.find((call) => call.init.method === "PATCH");
    const url = new URL(update!.url);
    expect(url.searchParams.get("profile_id")).toBe(`eq.${ME}`);
    expect(url.searchParams.get("id")).toBe("eq.1");
    expect(JSON.parse(update!.init.body as string)).toEqual({
      content: "Trains at 7pm",
      category: "general",
    });
  });

  it("refuses a missing note or health details without consent", async () => {
    expect(
      (await patchMe(req("PATCH", { memoryId: 99, content: "Changed time" }, cookieFor(ME))))
        .status,
    ).toBe(400);
    expect(
      (
        await patchMe(
          req(
            "PATCH",
            { memoryId: 1, content: "Recovering from a shoulder injury" },
            cookieFor(ME),
          ),
        )
      ).status,
    ).toBe(400);
    expect(calls.some((call) => call.init.method === "PATCH")).toBe(false);
  });
});

describe("session cookie", () => {
  it("issues a signed, HttpOnly, SameSite=Lax cookie on first chat", async () => {
    const res = await chatRoute(req("POST", chatBody));
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(new RegExp(`^${SESSION_COOKIE}=[0-9a-f-]{36}\\.[A-Za-z0-9_-]+;`));
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Lax");
    expect(set).toContain("Max-Age=31536000");
  });

  it("does not reissue a cookie for a valid session and uses its id", async () => {
    const res = await chatRoute(req("POST", chatBody, cookieFor(ME)));
    await Promise.all(pending);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(new Set(profileFilters())).toEqual(new Set([`eq.${ME}`]));
  });

  it("ignores a forged cookie and starts a fresh profile instead of reading the victim's", async () => {
    const forged = `${SESSION_COOKIE}=${VICTIM}.${createSessionToken(SESSION_SECRET, ME).split(".")[1]}`;
    const res = await chatRoute(req("POST", chatBody, forged));
    await Promise.all(pending);
    const newId = (res.headers.get("set-cookie") ?? "").split("=")[1].split(".")[0];
    expect(newId).not.toBe(VICTIM);
    expect(profileFilters()).not.toContain(`eq.${VICTIM}`);
    const upsert = calls.find((c) => c.init.method === "POST" && c.url.includes("/profiles"));
    expect(JSON.parse(upsert!.init.body as string).id).toBe(newId);
  });

  it("GET /api/me with a forged cookie reveals nothing and never queries the victim", async () => {
    const res = await getMe(req("GET", undefined, cookieFor(VICTIM, "wrong".repeat(10))));
    expect(await res.json()).toMatchObject({ memories: [], habit: null });
    expect(dbCalls()).toHaveLength(0);
  });
});

describe("POST /api/chat with memory", () => {
  it("puts remembered facts and habit into the system prompt", async () => {
    await chatRoute(req("POST", { ...chatBody, timeZone: "Asia/Kolkata" }, cookieFor(ME)));
    const first = calls.find((c) => c.url.includes("api.sarvam.ai"));
    const system = JSON.parse(first!.init.body as string).messages[0].content;
    expect(system).toContain("- Trains after work");
    expect(system).toContain("Gym log");
  });

  it("passes the tag-free reply to memory extraction", async () => {
    route = (url) =>
      url.hostname === "api.sarvam.ai"
        ? jsonResponse({ choices: [{ message: { content: "[cheer] Shabaash bhai!" } }] })
        : url.search.includes("select=")
          ? jsonResponse([state])
          : new Response(null, { status: 204 });
    await chatRoute(req("POST", chatBody, cookieFor(ME)));
    await Promise.all(pending);
    const extraction = calls.filter((c) => c.url.includes("api.sarvam.ai"))[1];
    const transcript = JSON.parse(extraction.init.body as string).messages[1].content;
    expect(transcript).toContain("Character: Shabaash bhai!");
    expect(transcript).not.toContain("[cheer]");
  });

  it("runs extraction after the reply", async () => {
    await chatRoute(req("POST", chatBody, cookieFor(ME)));
    await Promise.all(pending);
    expect(calls.filter((c) => c.url.includes("api.sarvam.ai"))).toHaveLength(2);
  });

  it("still replies when the database is down, and skips extraction", async () => {
    route = (url) =>
      url.hostname === "api.sarvam.ai"
        ? jsonResponse({ choices: [{ message: { content: "Chal bhai" } }] })
        : new Response("down", { status: 503 });
    const res = await chatRoute(req("POST", chatBody, cookieFor(ME)));
    await Promise.all(pending);
    expect(await res.json()).toEqual({ reply: "Chal bhai", gesture: "talk" });
    expect(calls.filter((c) => c.url.includes("api.sarvam.ai"))).toHaveLength(1);
  });

  it("works without any Supabase configuration (Phase 1 behaviour)", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    const res = await chatRoute(req("POST", chatBody));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(dbCalls()).toHaveLength(0);
  });

  it("loads memory and saves the profile in parallel, not one after the other", async () => {
    const order: string[] = [];
    let releaseUpsert!: () => void;
    route = (url, init) => {
      if (url.hostname === "api.sarvam.ai")
        return jsonResponse({
          choices: [{ message: { content: '{"facts":[],"went_to_gym":"none"}' } }],
        });
      if (url.pathname === "/rest/v1/profiles" && init.method === "POST") order.push("upsert");
      if (url.pathname === "/rest/v1/profiles" && url.search.includes("select=")) {
        order.push("load");
        return jsonResponse([state]);
      }
      return new Response(null, { status: 204 });
    };
    const fetchMock = vi.mocked(globalThis.fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes("/profiles") && init?.method === "POST") {
        // Hold the upsert open: the load must already have started.
        await new Promise<void>((r) => (releaseUpsert = r));
      }
      return original(input, init);
    });
    const done = chatRoute(req("POST", chatBody, cookieFor(ME)));
    await vi.waitFor(() => expect(order).toContain("load"));
    releaseUpsert();
    expect((await done).status).toBe(200);
  });

  it("a brand-new profile gets an empty memory state and still remembers the turn", async () => {
    route = (url) => {
      if (url.hostname === "api.sarvam.ai")
        return jsonResponse({
          choices: [
            { message: { content: '{"facts":[{"text":"Trains at 6am"}],"went_to_gym":"none"}' } },
          ],
        });
      if (url.pathname === "/rest/v1/profiles" && url.search.includes("select="))
        return jsonResponse([]);
      if (url.pathname === "/rest/v1/rpc/save_memories") return jsonResponse("ok");
      return new Response(null, { status: 204 });
    };
    const res = await chatRoute(req("POST", chatBody));
    await Promise.all(pending);
    expect(res.status).toBe(200);
    const save = calls.find((c) => c.url.endsWith("/rpc/save_memories"));
    expect(JSON.parse(save!.init.body as string).p_facts[0].content).toBe("Trains at 6am");
  });

  it("falls back to the default timezone for an invalid one", async () => {
    await chatRoute(req("POST", { ...chatBody, timeZone: "Mars/Olympus" }, cookieFor(ME)));
    const upsert = calls.find((c) => c.init.method === "POST" && c.url.includes("/profiles"));
    expect(JSON.parse(upsert!.init.body as string).timezone).toBe("Asia/Kolkata");
  });
});

describe("/api/me", () => {
  it("returns memories and habit for the session", async () => {
    const res = await getMe(
      req("GET", undefined, cookieFor(ME), "http://x/api/me?tz=Asia/Kolkata"),
    );
    const body = await res.json();
    expect(body.memories).toEqual(state.memories);
    expect(body.healthConsent).toBe(false);
    expect(body.habit.totalVisits).toBe(1);
  });

  it("returns an empty state with no session and creates nothing", async () => {
    const res = await getMe(req("GET"));
    expect(await res.json()).toMatchObject({ enabled: true, memories: [] });
    expect(dbCalls()).toHaveLength(0);
  });

  it("reports memory disabled when Supabase is not configured", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect((await (await getMe(req("GET"))).json()).enabled).toBe(false);
  });

  it("PATCH sets health consent only for the caller, and requires a boolean", async () => {
    const ok = await patchMe(req("PATCH", { healthConsent: true }, cookieFor(ME)));
    expect(ok.status).toBe(200);
    expect(profileFilters()).toEqual([`eq.${ME}`]);
    expect((await patchMe(req("PATCH", { healthConsent: "yes" }, cookieFor(ME)))).status).toBe(400);
    expect(
      (await patchMe(req("PATCH", { healthConsent: true, id: VICTIM }, cookieFor(ME)))).status,
    ).toBe(400);
  });

  it("PATCH without a session is rejected", async () => {
    expect((await patchMe(req("PATCH", { healthConsent: true }))).status).toBe(400);
    expect(dbCalls()).toHaveLength(0);
  });

  it("DELETE removes the caller's profile and clears the cookie", async () => {
    const res = await deleteMe(req("DELETE", undefined, cookieFor(ME)));
    expect(res.status).toBe(200);
    const del = dbCalls();
    expect(del).toHaveLength(1);
    expect(del[0].pathname).toBe("/rest/v1/profiles");
    expect(del[0].searchParams.get("id")).toBe(`eq.${ME}`);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("DELETE reports failure instead of pretending to forget", async () => {
    route = () => new Response("down", { status: 503 });
    const res = await deleteMe(req("DELETE", undefined, cookieFor(ME)));
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("POST /api/reply with memory", () => {
  const enc = new TextEncoder();
  const sseBody = (text: string) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(
            enc.encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
            ),
          );
          c.close();
        },
      }),
    );

  it("uses the memory prompt and feeds the spoken reply, tag-free, to extraction", async () => {
    route = (url, init) => {
      if (url.pathname === "/v2/chat/completions") {
        const sent = JSON.parse(init.body as string);
        return sent.stream
          ? sseBody("[cheer] Shabaash bhai, aaj ka kaam ho gaya!")
          : jsonResponse({
              choices: [{ message: { content: '{"facts":[],"went_to_gym":"today"}' } }],
            });
      }
      if (url.pathname === "/text-to-speech/stream") return new Response("MP3");
      if (url.pathname === "/rest/v1/profiles" && url.search.includes("select="))
        return jsonResponse([state]);
      return new Response(null, { status: 204 });
    };
    const res = await replyRoute(req("POST", chatBody, cookieFor(ME)));
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    await Promise.all(pending);
    expect(events.at(-1)).toEqual({ type: "done", reply: "Shabaash bhai, aaj ka kaam ho gaya!" });

    const sarvamCalls = calls.filter((c) => c.url.includes("api.sarvam.ai/v2/chat"));
    const main = JSON.parse(sarvamCalls[0].init.body as string);
    expect(main.messages[0].content).toContain("- Trains after work");
    const extraction = JSON.parse(sarvamCalls[1].init.body as string).messages[1].content;
    expect(extraction).toContain("Character: Shabaash bhai, aaj ka kaam ho gaya!");
    expect(extraction).not.toContain("[cheer]");
    const visit = calls.find((c) => c.url.includes("/gym_visits"));
    expect(visit).toBeDefined();
    expect(new Set(profileFilters())).toEqual(new Set([`eq.${ME}`]));
  });

  it("does not remember a reply that failed", async () => {
    route = (url) => {
      if (url.pathname === "/v2/chat/completions")
        return jsonResponse({ error: { message: "x" } }, 503);
      if (url.pathname === "/rest/v1/profiles" && url.search.includes("select="))
        return jsonResponse([state]);
      return new Response(null, { status: 204 });
    };
    await (await replyRoute(req("POST", chatBody, cookieFor(ME)))).text();
    await Promise.all(pending);
    expect(calls.filter((c) => c.url.includes("api.sarvam.ai"))).toHaveLength(1);
  });
});
