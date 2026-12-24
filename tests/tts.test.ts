import { describe, expect, it } from "vitest";
import { synthesize, TTS_MAX_CHARS } from "@/lib/sarvam/tts";
import { wavDurationSeconds } from "@/lib/sarvam/audio";
import { config, header, jsonResponse, mockFetch } from "./helpers";

/** 1 second of 16-bit mono silence at 8 kHz, with a canonical 44-byte header. */
function makeWav(seconds: number, rate = 8000): Uint8Array {
  const dataLen = seconds * rate * 2;
  const buf = new Uint8Array(44 + dataLen);
  const v = new DataView(buf.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, i) => (buf[o + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataLen, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataLen, true);
  return buf;
}

describe("synthesize", () => {
  it("builds the request and decodes base64 WAV audio", async () => {
    const wav = makeWav(2);
    const b64 = Buffer.from(wav).toString("base64");
    const { fetch, calls } = mockFetch(() => jsonResponse({ request_id: "t1", audios: [b64] }));
    const r = await synthesize(
      config,
      { text: "चलो भाई", language: "hi-IN", pace: 1.1 },
      { fetch },
    );

    expect(calls[0].url).toBe("https://api.sarvam.ai/text-to-speech");
    expect(header(calls[0], "api-subscription-key")).toBe(config.apiKey);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({
      text: "चलो भाई",
      language_code: "hi-IN",
      model: "bulbul:v4-flash",
      pace: 1.1,
      output_audio_codec: "wav",
    });

    expect(Buffer.from(r.audio).equals(Buffer.from(wav))).toBe(true);
    expect(r.durationSeconds).toBeCloseTo(2, 5);
    expect(r.meta.requestId).toBe("t1");
  });

  it("sends the configured speaker only when set", async () => {
    const b64 = Buffer.from(makeWav(1)).toString("base64");
    const { fetch, calls } = mockFetch(() => jsonResponse({ audios: [b64] }));
    await synthesize(
      { ...config, ttsSpeaker: "shubh_hi_conversational" },
      { text: "x", language: "hi-IN" },
      { fetch },
    );
    expect(JSON.parse(calls[0].init.body as string).speaker).toBe("shubh_hi_conversational");
  });

  it("rejects out-of-range text without calling the network", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({}));
    await expect(
      synthesize(config, { text: "", language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({ kind: "bad_request" });
    await expect(
      synthesize(config, { text: "a".repeat(TTS_MAX_CHARS + 1), language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({ kind: "bad_request" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["missing audios", { request_id: "x" }],
    ["empty audios", { audios: [] }],
    ["non-string audio", { audios: [123] }],
  ])("rejects a malformed response: %s", async (_n, body) => {
    const { fetch } = mockFetch(() => jsonResponse(body));
    await expect(
      synthesize(config, { text: "x", language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });

  it("rejects empty decoded audio", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ audios: [""] }));
    await expect(
      synthesize(config, { text: "x", language: "hi-IN" }, { fetch }),
    ).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });
});

describe("wavDurationSeconds", () => {
  it("returns undefined for non-WAV data", () => {
    expect(wavDurationSeconds(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(wavDurationSeconds(new Uint8Array(64))).toBeUndefined();
  });
});
