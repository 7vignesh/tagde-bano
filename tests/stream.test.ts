import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStream } from "@/lib/sarvam/chat-stream";
import { synthesizeStream } from "@/lib/sarvam/tts-stream";
import { SarvamError } from "@/lib/sarvam/errors";
import { parseReplyEvents, ReplyStreamError } from "@/lib/voice/reply-stream-client";
import { FAKE_KEY, config, hangingFetch, jsonResponse, mockFetch } from "./helpers";

const enc = new TextEncoder();

/** A Response whose body arrives in the given pieces, like a real stream. */
function streamed(pieces: string[], status = 200, contentType = "text/event-stream") {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pieces) c.enqueue(enc.encode(p));
      c.close();
    },
  });
  return new Response(body, { status, headers: { "content-type": contentType } });
}

const sse = (...deltas: string[]) => [
  ...deltas.map(
    (d) =>
      `data: ${JSON.stringify({ choices: [{ delta: { content: d }, finish_reason: null }] })}\n\n`,
  ),
  `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } })}\n\n`,
  "data: [DONE]\n\n",
];

async function collect(gen: AsyncGenerator<string>) {
  const out: string[] = [];
  for await (const x of gen) out.push(x);
  return out;
}

const input = { language: "hi-IN" as const, messages: [{ role: "user" as const, content: "hi" }] };

describe("chatStream", () => {
  it("sends a streaming request with the same model and prompt", async () => {
    const { fetch, calls } = mockFetch(() => streamed(sse("Chal")));
    await collect(chatStream(config, input, { fetch }));
    const body = JSON.parse(calls[0].init.body as string);
    expect(calls[0].url).toBe("https://api.sarvam.ai/v2/chat/completions");
    expect(body).toMatchObject({
      model: "sarvam-105b-conversations",
      stream: true,
      max_tokens: 200,
    });
    expect(body.messages[0].role).toBe("system");
  });

  it("yields deltas in order, skipping usage and role-only chunks", async () => {
    const pieces = [
      `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\n`,
      ...sse("[flex]", " Dekh", " bhai!"),
    ];
    const { fetch } = mockFetch(() => streamed(pieces));
    expect(await collect(chatStream(config, input, { fetch }))).toEqual([
      "[flex]",
      " Dekh",
      " bhai!",
    ]);
  });

  it("handles events split across network chunks and CRLF line endings", async () => {
    const whole = sse("Haan", " bhai").join("").replace(/\n/g, "\r\n");
    const pieces = whole.match(/[\s\S]{1,7}/g)!;
    const { fetch } = mockFetch(() => streamed(pieces));
    expect((await collect(chatStream(config, input, { fetch }))).join("")).toBe("Haan bhai");
  });

  it("maps HTTP errors like the JSON client and redacts the key", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ error: { message: `bad ${FAKE_KEY}` } }, 403));
    const err = await collect(chatStream(config, input, { fetch })).catch((e) => e);
    expect(err).toBeInstanceOf(SarvamError);
    expect(err).toMatchObject({ kind: "auth", status: 403 });
    expect(err.message).not.toContain(FAKE_KEY);
  });

  it.each([
    ["malformed JSON", ["data: {not json\n\n"], "invalid_response"],
    ["unexpected shape", [`data: ${JSON.stringify({ choices: "x" })}\n\n`], "invalid_response"],
    [
      "mid-stream error event",
      [...sse("Haan").slice(0, 1), `data: ${JSON.stringify({ error: { message: "boom" } })}\n\n`],
      "server",
    ],
  ])("rejects %s", async (_n, pieces, kind) => {
    const { fetch } = mockFetch(() => streamed(pieces));
    await expect(collect(chatStream(config, input, { fetch }))).rejects.toMatchObject({ kind });
  });

  it("times out and cancels", async () => {
    await expect(
      collect(chatStream(config, input, { fetch: hangingFetch(), timeoutMs: 20 })),
    ).rejects.toMatchObject({ kind: "timeout" });
    const c = new AbortController();
    const p = collect(chatStream(config, input, { fetch: hangingFetch(), signal: c.signal }));
    c.abort();
    await expect(p).rejects.toMatchObject({ kind: "aborted" });
  });

  it("a stream that stalls mid-body times out", async () => {
    const fetch = async (_u: string, init?: RequestInit) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(sse("Haan")[0]));
            init?.signal?.addEventListener("abort", () =>
              c.error(new DOMException("t", "AbortError")),
            );
          },
        }),
        { status: 200 },
      );
    await expect(
      collect(chatStream(config, input, { fetch, timeoutMs: 30 })),
    ).rejects.toMatchObject({
      kind: "timeout",
    });
  });
});

describe("synthesizeStream", () => {
  it("requests MP3 from the stream endpoint with the configured model", async () => {
    const { fetch, calls } = mockFetch(() => streamed(["ID3"], 200, "audio/mpeg"));
    const r = await synthesizeStream(config, { text: "Chal bhai.", language: "hi-IN" }, { fetch });
    expect(calls[0].url).toBe("https://api.sarvam.ai/text-to-speech/stream");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      text: "Chal bhai.",
      language_code: "hi-IN",
      model: "bulbul:v4-flash",
      output_audio_codec: "mp3",
    });
    expect(r.mimeType).toBe("audio/mpeg");
  });

  it("rejects empty text without calling the network, and maps rate limits", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({}, 429));
    await expect(
      synthesizeStream(config, { text: "", language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({ kind: "bad_request" });
    expect(calls).toHaveLength(0);
    await expect(
      synthesizeStream(config, { text: "x", language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({ kind: "rate_limit" });
  });
});

describe("parseReplyEvents (client)", () => {
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  const b64 = btoa("ID3fake");

  async function events(pieces: string[]) {
    const out: unknown[] = [];
    for await (const e of parseReplyEvents(streamed(pieces).body!)) out.push(e);
    return out;
  }

  it("parses gesture, sentences and done, decoding audio", async () => {
    const out = (await events([
      line({ type: "gesture", gesture: "flex" }),
      line({ type: "sentence", index: 0, text: "Dekh bhai!", audio: b64 }),
      line({ type: "done", reply: "Dekh bhai!" }),
    ])) as { type: string; audio?: Blob }[];
    expect(out.map((e) => e.type)).toEqual(["gesture", "sentence", "done"]);
    expect(out[1].audio).toBeInstanceOf(Blob);
    expect(out[1].audio!.type).toBe("audio/mpeg");
  });

  it("maps unknown gestures to talk and survives split lines", async () => {
    const whole =
      line({ type: "gesture", gesture: "moonwalk" }) + line({ type: "done", reply: "x" });
    const out = (await events(whole.match(/[\s\S]{1,5}/g)!)) as { gesture?: string }[];
    expect(out[0].gesture).toBe("talk");
  });

  it("an error before any sentence is marked safe to fall back", async () => {
    const err = await events([
      line({ type: "error", kind: "server", message: "Try again." }),
    ]).catch((e) => e);
    expect(err).toBeInstanceOf(ReplyStreamError);
    expect(err.beforeSpeech).toBe(true);
    expect(err.message).toBe("Try again.");
  });

  it("an error after a sentence is not a fallback (it would repeat speech)", async () => {
    const err = await events([
      line({ type: "sentence", index: 0, text: "Haan.", audio: b64 }),
      line({ type: "error", kind: "server", message: "x" }),
    ]).catch((e) => e);
    expect(err.beforeSpeech).toBe(false);
  });

  it("a stream that ends without done is an error", async () => {
    const err = await events([line({ type: "gesture", gesture: "nod" })]).catch((e) => e);
    expect(err).toBeInstanceOf(ReplyStreamError);
    expect(err.beforeSpeech).toBe(true);
  });

  it("rejects malformed lines", async () => {
    await expect(events(["{oops\n"])).rejects.toBeInstanceOf(ReplyStreamError);
    await expect(events([line({ type: "sentence", index: 0, text: "x" })])).rejects.toBeInstanceOf(
      ReplyStreamError,
    );
  });
});

describe("POST /api/reply", () => {
  let upstream: ReturnType<typeof vi.fn>;
  let POST: (r: Request) => Promise<Response>;

  beforeEach(async () => {
    vi.stubEnv("SARVAM_API_KEY", FAKE_KEY);
    vi.stubEnv("SUPABASE_URL", "");
    upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    ({ POST } = await import("@/app/api/reply/route"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const req = (body: unknown, signal?: AbortSignal) =>
    new Request("http://x/api/reply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  const body = { language: "hi-IN", messages: [{ role: "user", content: "mann nahi hai" }] };

  async function readEvents(res: Response) {
    const text = await res.text();
    return text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  }

  function route(chatPieces: string[], tts: (text: string) => Response) {
    upstream.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/v2/chat/completions")) return streamed(chatPieces);
      return tts(JSON.parse(init.body as string).text);
    });
  }

  it("streams gesture, then each sentence with audio, then done", async () => {
    route(
      sse("[poi", "nt] Mann ko ghar", " pe chhod de bhai. Tu chal", " mere saath. Teesri baat."),
      (t) => streamed([`MP3:${t}`], 200, "audio/mpeg"),
    );
    const res = await POST(req(body));
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const events = await readEvents(res);
    expect(events.map((e) => e.type)).toEqual(["gesture", "sentence", "sentence", "done"]);
    expect(events[0].gesture).toBe("point");
    expect(events[1]).toMatchObject({ index: 0, text: "Mann ko ghar pe chhod de bhai." });
    expect(atob(events[1].audio)).toBe("MP3:Mann ko ghar pe chhod de bhai.");
    expect(events[2].text).toBe("Tu chal mere saath.");
    // Two-sentence limit, same as /api/chat. The third sentence is never synthesized.
    expect(events[3].reply).toBe("Mann ko ghar pe chhod de bhai. Tu chal mere saath.");
    const ttsTexts = upstream.mock.calls.filter((c) => String(c[0]).includes("text-to-speech"));
    expect(ttsTexts).toHaveLength(2);
  });

  it("never sends a gesture tag to speech", async () => {
    route(sse("[cheer]", " Shabaash bhai, kya baat hai!"), (t) => streamed([t], 200, "audio/mpeg"));
    const events = await readEvents(await POST(req(body)));
    for (const c of upstream.mock.calls.filter((c) => String(c[0]).includes("text-to-speech"))) {
      expect(JSON.parse(c[1].body).text).not.toMatch(/\[/);
    }
    expect(events.at(-1).reply).toBe("Shabaash bhai, kya baat hai!");
  });

  it("reports an error event with a safe message when chat fails mid-stream", async () => {
    route(
      [
        ...sse("Haan").slice(0, 1),
        `data: ${JSON.stringify({ error: { message: `leak ${FAKE_KEY}` } })}\n\n`,
      ],
      () => streamed(["x"], 200, "audio/mpeg"),
    );
    const res = await POST(req(body));
    const text = await res.text();
    expect(text).not.toContain(FAKE_KEY);
    const last = JSON.parse(text.trim().split("\n").at(-1)!);
    expect(last).toMatchObject({ type: "error", kind: "server", spoken: false });
  });

  it("reports TTS failure as an error, marking whether speech was already sent", async () => {
    route(sse("Pehli baat hai yeh bhai. Doosri baat hai yeh."), (t) =>
      t.startsWith("Doosri")
        ? jsonResponse({ error: { message: "x" } }, 503)
        : streamed(["ok"], 200, "audio/mpeg"),
    );
    const events = await readEvents(await POST(req(body)));
    expect(events.map((e) => e.type)).toEqual(["gesture", "sentence", "error"]);
    expect(events.at(-1).spoken).toBe(true);
  });

  it("a tag-only reply is an invalid response", async () => {
    route(sse("[flex]"), () => streamed(["x"], 200, "audio/mpeg"));
    const events = await readEvents(await POST(req(body)));
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "invalid_response" });
  });

  it("rejects invalid input with 400 before calling Sarvam", async () => {
    const res = await POST(req({ language: "xx", messages: [] }));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("returns a JSON error (not a stream) when Sarvam is not configured", async () => {
    vi.stubEnv("SARVAM_API_KEY", "");
    const res = await POST(req(body));
    expect(res.status).toBe(500);
    expect((await res.json()).error.kind).toBe("missing_credentials");
  });

  it("stops and sends nothing more when the client disconnects", async () => {
    const c = new AbortController();
    upstream.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/v2/chat/completions")) {
        return new Response(
          new ReadableStream({
            start(ctrl) {
              ctrl.enqueue(enc.encode(sse("Haan bhai, ")[0]));
              init.signal?.addEventListener("abort", () =>
                ctrl.error(new DOMException("a", "AbortError")),
              );
            },
          }),
        );
      }
      return streamed(["x"], 200, "audio/mpeg");
    });
    const res = await POST(req(body, c.signal));
    setTimeout(() => c.abort(), 20);
    const text = await res.text();
    expect(text).not.toContain('"type":"error"');
    expect(text).not.toContain('"type":"done"');
  });
});
