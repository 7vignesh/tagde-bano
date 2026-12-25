import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as transcribeRoute } from "@/app/api/transcribe/route";
import { POST as chatRoute } from "@/app/api/chat/route";
import { POST as replyRoute } from "@/app/api/reply/route";
import { POST as speakRoute } from "@/app/api/speak/route";
import { buildConversationPrompt } from "@/lib/character/system-prompt";
import { conversationStarters } from "@/lib/character/starters";
import { LANGUAGES, type LanguageCode } from "@/lib/sarvam/languages";
import { FAKE_KEY, jsonResponse } from "./helpers";

const json = (body: unknown) =>
  new Request("http://x/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

function audioForm(fields: Record<string, string> = { language: "hi-IN" }, bytes = 10) {
  const form = new FormData();
  form.append("audio", new File([new Uint8Array(bytes)], "a.webm", { type: "audio/webm" }));
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new Request("http://x/api/transcribe", { method: "POST", body: form });
}

let upstream: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("SARVAM_API_KEY", FAKE_KEY);
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("VOICE_BUDGET_MILLI_CREDITS", "");
  upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("workout switch callback", () => {
  const chest = "भाई, आज chest मारेंगे। पहले कौन सी exercise करूँ?";
  const back = "Actually, आज back करते हैं। शुरुआत किससे करूँ?";
  const cue = "Refer to their earlier chest plan and the switch to back in your opening sentence.";

  it("recognizes a short spoken change of plan", () => {
    expect(
      buildConversationPrompt("hi-IN", [
        { role: "user", content: "Chest मारेंगे।" },
        { role: "user", content: "नहीं, back करेंगे।" },
      ]),
    ).toContain(cue);
  });

  it.each([
    ["fallback", chatRoute],
    ["stream", replyRoute],
  ] as const)(
    "sends the grounded callback and new-plan cue via the %s path",
    async (_name, route) => {
      upstream.mockResolvedValue(new Response(null, { status: 503 }));
      const res = await route(
        json({
          language: "hi-IN",
          messages: [
            { role: "user", content: chest },
            { role: "assistant", content: "Incline dumbbell press से शुरुआत कर।" },
            { role: "user", content: back },
          ],
        }),
      );
      await res.text();
      const system = JSON.parse(upstream.mock.calls[0][1].body).messages[0].content;
      expect(system).toContain(cue);
      expect(system).toContain("one practical first step for back");
    },
  );

  it.each(Object.keys(LANGUAGES) as LanguageCode[])(
    "recognizes the localized %s starters",
    (lang) => {
      const [first] = conversationStarters(lang);
      const [second] = conversationStarters(lang, first);
      expect(
        buildConversationPrompt(lang, [
          { role: "user", content: first },
          { role: "user", content: second },
        ]),
      ).toContain(cue);
    },
  );

  it.each([
    ["back pain", chest, "Actually, आज back pain है।"],
    ["comparison", chest, "Chest और back में क्या फर्क है?"],
    ["earlier topic already changed", "आज legs करेंगे।", back],
  ])("avoids implying a chest-to-back switch for %s", (_name, previous, latest) => {
    expect(
      buildConversationPrompt("hi-IN", [
        { role: "user", content: previous },
        { role: "user", content: latest },
      ]),
    ).not.toContain(cue);
  });
});

describe("voice budget", () => {
  const chatRequest = () =>
    json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] });

  it.each([
    ["transcribe", transcribeRoute, () => audioForm(), "recording", 250],
    ["reply", replyRoute, chatRequest, "reply", 2000],
    ["chat", chatRoute, chatRequest, "reply", 1500],
    ["speak", speakRoute, () => json({ text: "chalo", language: "hi-IN" }), "speech", 10],
  ] as const)(
    "blocks %s before Sarvam when the budget is exhausted",
    async (_name, route, request, lane, cost) => {
      vi.stubEnv("VOICE_BUDGET_MILLI_CREDITS", "200000");
      vi.stubEnv("SUPABASE_URL", "https://store.example");
      vi.stubEnv("SUPABASE_SECRET_KEY", "fake-db-key-for-tests-only");
      vi.stubEnv("SESSION_SECRET", "fake-session-secret-for-tests-only");
      upstream.mockResolvedValue(jsonResponse("budget"));
      const res = await route(request());
      expect(res.status).toBe(429);
      expect(res.headers.get("set-cookie")).toContain("HttpOnly");
      expect(await res.json()).toMatchObject({ error: { kind: "voice_budget" } });
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0][0]).toBe(
        "https://store.example/rest/v1/rpc/reserve_voice_budget",
      );
      expect(JSON.parse(upstream.mock.calls[0][1].body)).toMatchObject({
        p_lane: lane,
        p_cost: cost,
      });
    },
  );

  it("blocks production traffic when the budget store is unavailable", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await replyRoute(chatRequest())).status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("POST /api/chat", () => {
  it("returns the reply", async () => {
    upstream.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "Chal bhai" } }] }));
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "Chal bhai", gesture: "talk" });
  });

  it("strips the gesture tag so it is never spoken, and returns it separately", async () => {
    upstream.mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: "[flex] Dekh bhai, pump!" } }] }),
    );
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    expect(await res.json()).toEqual({ reply: "Dekh bhai, pump!", gesture: "flex" });
  });

  it("asks the model for a gesture tag", async () => {
    upstream.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "Haan" } }] }));
    await chatRoute(json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }));
    const system = JSON.parse(upstream.mock.calls[0][1].body).messages[0].content;
    expect(system).toContain("[squat]");
  });

  it("treats a tag-only reply as an invalid response instead of speaking nothing", async () => {
    upstream.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "[cheer]" } }] }));
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    expect(res.status).toBe(502);
    expect((await res.json()).error.kind).toBe("invalid_response");
  });

  it.each([
    ["bad language", { language: "xx", messages: [{ role: "user", content: "hi" }] }],
    ["no messages", { language: "hi-IN", messages: [] }],
    [
      "ends with assistant",
      { language: "hi-IN", messages: [{ role: "assistant", content: "hi" }] },
    ],
    ["system role", { language: "hi-IN", messages: [{ role: "system", content: "hi" }] }],
    ["too long", { language: "hi-IN", messages: [{ role: "user", content: "a".repeat(1001) }] }],
  ])("rejects invalid input without calling Sarvam: %s", async (_n, body) => {
    const res = await chatRoute(json(body));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON body", async () => {
    const res = await chatRoute(new Request("http://x", { method: "POST", body: "nope" }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/speak", () => {
  it("returns WAV bytes", async () => {
    const wav = Buffer.from("RIFFxxxxWAVE").toString("base64");
    upstream.mockResolvedValue(jsonResponse({ audios: [wav] }));
    const res = await speakRoute(json({ text: "chalo", language: "hi-IN" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("RIFFxxxxWAVE");
  });

  it("rejects empty text", async () => {
    const res = await speakRoute(json({ text: "  ", language: "hi-IN" }));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("POST /api/transcribe", () => {
  it("returns the transcript", async () => {
    upstream.mockResolvedValue(jsonResponse({ transcript: "gym chalo", language_code: "hi-IN" }));
    const res = await transcribeRoute(audioForm());
    expect(await res.json()).toEqual({ transcript: "gym chalo", languageCode: "hi-IN" });
    const sent = upstream.mock.calls[0][1].body as FormData;
    expect((sent.get("file") as File).name).toBe("a.webm");
  });

  it("rejects missing audio, bad language and oversized audio", async () => {
    const noAudio = new FormData();
    noAudio.append("language", "hi-IN");
    const r1 = await transcribeRoute(new Request("http://x", { method: "POST", body: noAudio }));
    const r2 = await transcribeRoute(audioForm({ language: "xx" }));
    const r3 = await transcribeRoute(audioForm({ language: "hi-IN" }, 5 * 1024 * 1024 + 1));
    expect([r1.status, r2.status, r3.status]).toEqual([400, 400, 400]);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects a non-form body", async () => {
    const res = await transcribeRoute(json({}));
    expect(res.status).toBe(400);
  });
});

describe("route error mapping", () => {
  it("hides upstream detail and the key on auth failure", async () => {
    upstream.mockResolvedValue(
      jsonResponse(
        { error: { message: `bad key ${FAKE_KEY}`, code: "invalid_api_key_error" } },
        403,
      ),
    );
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain("bad key");
    expect(JSON.parse(text).error.kind).toBe("auth");
  });

  it("passes rate limits through as 429", async () => {
    upstream.mockResolvedValue(jsonResponse({ error: { message: "slow" } }, 429));
    const res = await speakRoute(json({ text: "x", language: "hi-IN" }));
    expect(res.status).toBe(429);
  });

  it("reports a missing server key without leaking config", async () => {
    vi.stubEnv("SARVAM_API_KEY", "");
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    expect(res.status).toBe(500);
    expect(JSON.parse(await res.text()).error.kind).toBe("missing_credentials");
  });
});

describe("reply length", () => {
  beforeEach(() => vi.stubEnv("SUPABASE_URL", ""));

  it("trims long replies to two sentences before they are spoken", async () => {
    upstream.mockResolvedValue(
      jsonResponse({
        choices: [{ message: { content: "[talk] Ek baat. Doosri baat. Teesri baat. Chauthi." } }],
      }),
    );
    const res = await chatRoute(
      json({ language: "hi-IN", messages: [{ role: "user", content: "hi" }] }),
    );
    expect((await res.json()).reply).toBe("Ek baat. Doosri baat.");
  });
});
