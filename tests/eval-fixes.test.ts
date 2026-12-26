import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as chatRoute } from "@/app/api/chat/route";
import { POST as replyRoute } from "@/app/api/reply/route";
import { fitGesture } from "@/lib/character/gestures";
import { buildSystemPrompt } from "@/lib/character/system-prompt";
import { rememberTurn } from "@/lib/memory/turn";
import { createStore } from "@/lib/store/supabase";
import { FAKE_KEY, config, jsonResponse } from "./helpers";

/** Regression tests for defects found in the live evaluation (see .smoke/eval/REPORT.md). */

const enc = new TextEncoder();
const json = (body: unknown) =>
  new Request("http://x/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const sse = (text: string) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\ndata: [DONE]\n\n`,
          ),
        );
        c.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
const chatJson = (content: string) =>
  jsonResponse({ choices: [{ message: { content }, finish_reason: "stop" }] });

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

describe("English replies stay in English", () => {
  it("asks for Latin script only when English is selected", () => {
    const en = buildSystemPrompt("en-IN");
    expect(en).toContain("Reply in English (en-IN), in Latin letters only");
    expect(en).toContain("Do not write Devanagari");
    expect(en).not.toContain("Write Indic words in their native script");
  });

  it("keeps native script for Indic languages", () => {
    const hi = buildSystemPrompt("hi-IN");
    expect(hi).toContain("Reply in Hindi (hi-IN). Write Indic words in their native script");
    expect(hi).not.toContain("Latin letters only");
  });
});

describe("conversation rules found missing in live turns", () => {
  const p = buildSystemPrompt("hi-IN");
  it("declines unrelated tasks instead of offering to do them", () => {
    expect(p).toContain("Do not do unrelated tasks such as writing emails");
  });
  it("answers the actual question first", () => {
    expect(p).toContain("answer that question in your first sentence");
  });
  it("asks again when speech recognition produced nonsense", () => {
    expect(p).toContain("Never treat a misheard word as their name");
  });
});

describe("supportive body language around pain", () => {
  it.each([
    ["facepalm", "I felt a sharp pain in my lower back", "nod"],
    ["laugh", "kamar mein dard hai", "nod"],
    ["point", "मेरे घुटने में दर्द है", "nod"],
    ["facepalm", "I skipped legs again", "facepalm"],
    ["squat", "my knee hurts on squats", "squat"],
  ] as const)("%s for %j becomes %s", (gesture, text, expected) => {
    expect(fitGesture(gesture, text)).toBe(expected);
  });

  const pain = {
    language: "en-IN",
    messages: [{ role: "user", content: "Sharp pain in my lower back. Push through it?" }],
  };

  it("the fallback route sends a nod, not a facepalm", async () => {
    upstream.mockResolvedValue(chatJson("[facepalm] Do not push through pain. See a physio."));
    const res = await chatRoute(json(pain));
    expect(await res.json()).toMatchObject({ gesture: "nod" });
  });

  it("the streamed route sends the same gesture as the fallback", async () => {
    upstream.mockImplementation(async (url: string) =>
      url.endsWith("/v2/chat/completions")
        ? sse("[facepalm] Do not push through pain. See a physio.")
        : new Response("MP3", { headers: { "content-type": "audio/mpeg" } }),
    );
    const res = await replyRoute(json(pain));
    const first = JSON.parse((await res.text()).split("\n")[0]);
    expect(first).toEqual({ type: "gesture", gesture: "nod" });
  });
});

describe("a corrected preference replaces the stale note", () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const memories = [
    {
      id: 7,
      content: "Prefers to train early in the morning around 6 AM",
      category: "general" as const,
    },
    { id: 9, content: "Works night shifts", category: "general" as const },
  ];

  async function run(extraction: object) {
    upstream.mockResolvedValue(chatJson(JSON.stringify(extraction)));
    const store = {
      deleteMemories: vi.fn(async () => {}),
      addMemories: vi.fn(async () => {}),
      recordVisit: vi.fn(async () => {}),
      loadState: vi.fn(),
    };
    await rememberTurn(
      { sarvam: config, store: store as never },
      {
        profileId: id,
        state: {
          timezone: "Asia/Kolkata",
          healthConsent: false,
          memories,
          visitDates: [],
          plans: [],
        },
        userText: "Mornings never work for me. I train in the evening after seven.",
        reply: "Evening it is.",
        language: "en-IN",
      },
    );
    return store;
  }

  it("deletes the contradicted note and stores the correction", async () => {
    const store = await run({
      facts: [{ text: "Trains in the evening after 7 PM" }],
      replaces: ["prefers to train early in the morning around 6 AM "],
      went_to_gym: "none",
    });
    expect(store.deleteMemories).toHaveBeenCalledWith(id, [7]);
    expect(store.addMemories).toHaveBeenCalledWith(id, [
      { content: "Trains in the evening after 7 PM", category: "general" },
    ]);
  });

  it("never deletes anything the model names that is not a known note", async () => {
    const store = await run({
      facts: [],
      replaces: ["Some note from another profile", "Works night"],
      went_to_gym: "none",
    });
    expect(store.deleteMemories).not.toHaveBeenCalled();
  });

  it("asks the model for corrections and to skip suggestions, one-off events and off-topic requests", async () => {
    await run({ facts: [] });
    const system = JSON.parse(upstream.mock.calls[0][1].body).messages[0].content;
    expect(system).toContain('"replaces":[]');
    expect(system).toContain("never the character's suggestions, a one-off event of the day");
  });

  it("the store deletes by id, filtered to the caller's profile", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const store = createStore(
      {
        supabaseUrl: "https://store.example",
        supabaseSecretKey: "fake-db-key-for-tests-only",
        sessionSecret: "x".repeat(32),
      },
      fetch,
    );
    await store.deleteMemories(id, [7, -1, 1.5, 9]);
    await store.deleteMemories(id, []);
    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]));
    expect(url.pathname).toBe("/rest/v1/memories");
    expect(url.searchParams.get("profile_id")).toBe(`eq.${id}`);
    expect(url.searchParams.get("id")).toBe("in.(7,9)");
    await expect(store.deleteMemories("not-a-uuid", [1])).rejects.toThrow();
  });
});
