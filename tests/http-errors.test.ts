import { describe, expect, it } from "vitest";
import { chat } from "@/lib/sarvam/chat";
import { transcribe } from "@/lib/sarvam/stt";
import { synthesize } from "@/lib/sarvam/tts";
import { SarvamError, redact } from "@/lib/sarvam/errors";
import { FAKE_KEY, config, hangingFetch, jsonResponse, mockFetch } from "./helpers";

const chatInput = {
  language: "hi-IN" as const,
  messages: [{ role: "user" as const, content: "hi" }],
};
const errBody = (message: string, code = "x") => ({
  error: { message, code, request_id: "req-9" },
});

describe("HTTP failures", () => {
  it.each([
    [403, "auth"],
    [401, "auth"],
    [402, "insufficient_credits"],
    [404, "model_unavailable"],
    [400, "bad_request"],
    [500, "server"],
    [503, "server"],
  ])("maps HTTP %i to %s", async (status, kind) => {
    const { fetch } = mockFetch(() => jsonResponse(errBody("nope"), status));
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(SarvamError);
    expect(err).toMatchObject({ kind, status, service: "chat", requestId: "req-9" });
  });

  it("reports an authentication failure on every service", async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse(errBody("Invalid API key", "invalid_api_key_error"), 403),
    );
    const audio = new Blob([new Uint8Array(1)]);
    for (const call of [
      () => chat(config, chatInput, { fetch }),
      () => transcribe(config, { audio }, { fetch }),
      () => synthesize(config, { text: "x", language: "hi-IN" }, { fetch }),
    ]) {
      await expect(call()).rejects.toMatchObject({
        kind: "auth",
        status: 403,
        code: "invalid_api_key_error",
      });
    }
  });

  it("reports rate limiting with Retry-After and does not retry", async () => {
    const { fetch, calls } = mockFetch(() =>
      jsonResponse(errBody("slow down", "rate_limit_exceeded_error"), 429, { "retry-after": "7" }),
    );
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err).toMatchObject({ kind: "rate_limit", status: 429, retryAfterSeconds: 7 });
    expect(calls).toHaveLength(1);
  });

  it("surfaces an unavailable model as the real upstream error", async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse(errBody("model not found", "not_found_error"), 404),
    );
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err.kind).toBe("model_unavailable");
    expect(err.message).toContain("model not found");
  });

  it("handles a non-JSON error body", async () => {
    const { fetch } = mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err).toMatchObject({ kind: "server", status: 502 });
    expect(err.message).not.toContain("html");
  });

  it("handles a 200 with a non-JSON body", async () => {
    const { fetch } = mockFetch(() => new Response("not json", { status: 200 }));
    await expect(chat(config, chatInput, { fetch })).rejects.toMatchObject({
      kind: "invalid_response",
    });
  });

  it("maps a network failure and leaks nothing from the cause", async () => {
    const fetch = async () => {
      throw new TypeError(`fetch failed for key ${FAKE_KEY}`);
    };
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err).toMatchObject({ kind: "network" });
    expect(err.message).not.toContain(FAKE_KEY);
  });
});

describe("cancellation and timeout", () => {
  it("times out", async () => {
    const err = await chat(config, chatInput, { fetch: hangingFetch(), timeoutMs: 20 }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ kind: "timeout", service: "chat" });
  });

  it("honours caller cancellation", async () => {
    const controller = new AbortController();
    const pending = chat(config, chatInput, {
      fetch: hangingFetch(),
      signal: controller.signal,
      timeoutMs: 5000,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: "aborted" });
  });

  it("reports an already-aborted signal as aborted", async () => {
    const err = await synthesize(
      config,
      { text: "x", language: "hi-IN" },
      { fetch: hangingFetch(), signal: AbortSignal.abort() },
    ).catch((e) => e);
    expect(err).toMatchObject({ kind: "aborted" });
  });
});

describe("secret redaction", () => {
  it("strips the configured key, bearer tokens and header echoes", () => {
    const text = `key=${FAKE_KEY} Authorization: Bearer abc.def api-subscription-key: hunter2hunter2`;
    const out = redact(text, [FAKE_KEY]);
    expect(out).not.toContain(FAKE_KEY);
    expect(out).not.toContain("abc.def");
    expect(out).not.toContain("hunter2");
  });

  it("redacts a key echoed inside an upstream error message", async () => {
    const { fetch } = mockFetch(() => jsonResponse(errBody(`bad key ${FAKE_KEY}`), 403));
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(err.message).not.toContain(FAKE_KEY);
    expect(err.message).toContain("[REDACTED]");
  });

  it("never serializes the key in an error", async () => {
    const { fetch } = mockFetch(() => jsonResponse(errBody(`bad key ${FAKE_KEY}`), 403));
    const err = await chat(config, chatInput, { fetch }).catch((e) => e);
    expect(JSON.stringify(err)).not.toContain(FAKE_KEY);
    expect(String(err.stack)).not.toContain(FAKE_KEY);
  });
});
