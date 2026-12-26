import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/judge/route";
import { admitVoice, voiceCost } from "@/lib/api/voice-budget";
import { hasJudgeAccess } from "@/lib/judge-access";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";

const secret = "offline-session-secret-with-at-least-32-characters";
const code = "offline-judge-access-code-with-at-least-32-characters";
const cookieHeader = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
const login = (value: string) =>
  POST(
    new Request("https://app.example/api/judge", {
      method: "POST",
      body: JSON.stringify({ code: value }),
    }),
  );

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SUPABASE_URL", "https://store.example");
  vi.stubEnv("SUPABASE_SECRET_KEY", "offline-db-key-for-testing");
  vi.stubEnv("SESSION_SECRET", secret);
  vi.stubEnv("JUDGE_ACCESS_CODE", code);
  vi.stubEnv("VOICE_BUDGET_MILLI_CREDITS", "");
  vi.stubEnv("JUDGE_BUDGET_MILLI_CREDITS", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("private judge access", () => {
  it("requires the private code and expires the signed access after one hour", async () => {
    expect((await login("wrong")).status).toBe(403);
    const response = await login(code);
    expect(response.status).toBe(200);
    expect(
      response.headers
        .getSetCookie()
        .every((cookie) => cookie.includes("HttpOnly") && cookie.includes("Secure")),
    ).toBe(true);
    const request = new Request("https://app.example", {
      headers: { cookie: cookieHeader(response) },
    });
    expect(hasJudgeAccess(request, secret)).toBe(true);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 3_600_001);
    expect(hasJudgeAccess(request, secret)).toBe(false);
  });

  it("rejects tampering and access copied into a different profile", async () => {
    const response = await login(code);
    const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
    const judge = cookies.find((cookie) => cookie.startsWith("tagde_judge="))!;
    const foreign = new Request("https://app.example", {
      headers: { cookie: `${judge}; ${SESSION_COOKIE}=${createSessionToken(secret)}` },
    });
    expect(hasJudgeAccess(foreign, secret)).toBe(false);
    const tampered = new Request("https://app.example", {
      headers: { cookie: cookieHeader(response).replace("tagde_judge=", "tagde_judge=x") },
    });
    expect(hasJudgeAccess(tampered, secret)).toBe(false);
  });

  it("reserves judge replies against the extended global ceiling and 30-turn limit", async () => {
    const response = await login(code);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json("ok"));
    vi.stubGlobal("fetch", fetch);
    const request = new Request("https://app.example/api/reply", {
      headers: { cookie: cookieHeader(response) },
    });
    expect((await admitVoice(request, "reply", voiceCost.streamed)).allowed).toBe(true);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string)).toMatchObject({
      p_budget: 250000,
      p_limit: 30,
    });
    await admitVoice(new Request("https://app.example/api/reply"), "reply", voiceCost.streamed);
    expect(JSON.parse(fetch.mock.calls[1][1]!.body as string)).toMatchObject({
      p_budget: 200000,
      p_limit: 6,
    });
  });
});
