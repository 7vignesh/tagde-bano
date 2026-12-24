import { describe, expect, it } from "vitest";
import { transcribe } from "@/lib/sarvam/stt";
import { config, header, jsonResponse, mockFetch } from "./helpers";

const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" });

describe("transcribe", () => {
  it("builds a multipart request to /speech-to-text with codemix by default", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({ request_id: "r1", transcript: "आज gym चलते हैं", language_code: "hi-IN" }),
    );
    const r = await transcribe(config, { audio, language: "hi-IN" }, { fetch });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.sarvam.ai/speech-to-text");
    expect(calls[0].init.method).toBe("POST");
    expect(header(calls[0], "api-subscription-key")).toBe(config.apiKey);
    const form = calls[0].init.body as FormData;
    expect(form.get("model")).toBe("saaras:v4");
    expect(form.get("mode")).toBe("codemix");
    expect(form.get("language_code")).toBe("hi-IN");
    expect(form.get("file")).toBeInstanceOf(Blob);

    expect(r.transcript).toBe("आज gym चलते हैं");
    expect(r.languageCode).toBe("hi-IN");
    expect(r.meta.requestId).toBe("r1");
  });

  it("auto-detects language when none is given", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse({ transcript: "hi", language_code: null }),
    );
    const r = await transcribe(config, { audio }, { fetch });
    expect((calls[0].init.body as FormData).get("language_code")).toBe("unknown");
    expect(r.languageCode).toBeNull();
  });

  it("strips MIME parameters from browser recordings (Sarvam rejects them)", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ transcript: "ok" }));
    const webm = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm;codecs=opus" });
    await transcribe(config, { audio: webm, filename: "a.webm" }, { fetch });
    const file = (calls[0].init.body as FormData).get("file") as File;
    expect(file.type).toBe("audio/webm");
    expect(file.name).toBe("a.webm");
    expect(file.size).toBe(3);
  });

  it("rejects a malformed response", async () => {
    const { fetch } = mockFetch(() => jsonResponse({ text: "wrong field" }));
    await expect(transcribe(config, { audio }, { fetch })).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });
});
