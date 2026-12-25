import { z } from "zod";
import { isGesture, type Gesture } from "@/lib/character/gestures";
import type { LanguageCode } from "@/lib/sarvam/languages";
import { ApiError, browserTimeZone, type ChatTurn } from "./client";

const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("gesture"), gesture: z.string() }),
  z.object({
    type: z.literal("sentence"),
    index: z.number().int().min(0),
    text: z.string(),
    audio: z.string().min(1),
  }),
  z.object({ type: z.literal("done"), reply: z.string() }),
  z.object({
    type: z.literal("error"),
    kind: z.string(),
    message: z.string(),
    spoken: z.boolean().optional(),
  }),
]);

export type ReplyEvent =
  | { type: "gesture"; gesture: Gesture }
  | { type: "sentence"; index: number; text: string; audio: Blob }
  | { type: "done"; reply: string };

/**
 * Thrown when the stream fails. `beforeSpeech` is true when no sentence was
 * received yet, so the caller can safely fall back to the non-streaming path
 * without the user hearing anything twice.
 */
export class ReplyStreamError extends ApiError {
  constructor(
    message: string,
    readonly beforeSpeech: boolean,
  ) {
    super(message);
  }
}

function decodeAudio(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "audio/mpeg" });
}

/** Parses an NDJSON body into events. Exported for tests. */
export async function* parseReplyEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ReplyEvent, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sentences = 0;
  let finished = false;
  const fail = (message: string): never => {
    throw new ReplyStreamError(message, sentences === 0);
  };
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") throw e;
        return fail("Lost connection to the server.");
      }
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = chunk.done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (!line.trim()) continue;
        let json: unknown;
        try {
          json = JSON.parse(line);
        } catch {
          return fail("The server sent an unexpected response.");
        }
        const parsed = eventSchema.safeParse(json);
        if (!parsed.success) return fail("The server sent an unexpected response.");
        const e = parsed.data;
        if (e.type === "error") return fail(e.message);
        if (e.type === "gesture") {
          yield { type: "gesture", gesture: isGesture(e.gesture) ? e.gesture : "talk" };
        } else if (e.type === "sentence") {
          sentences++;
          yield { type: "sentence", index: e.index, text: e.text, audio: decodeAudio(e.audio) };
        } else {
          finished = true;
          yield e;
          return;
        }
      }
      if (chunk.done) break;
    }
    if (!finished) fail("The reply ended early.");
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** Starts a streamed reply. Rejects with ReplyStreamError(beforeSpeech) on HTTP failure. */
export async function streamReply(
  messages: ChatTurn[],
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<AsyncGenerator<ReplyEvent, void, undefined>> {
  const res = await fetch("/api/reply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages, language, timeZone: browserTimeZone() }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => undefined);
    throw new ReplyStreamError(
      body?.error?.message ?? "Something went wrong. Try again.",
      res.status >= 500,
    );
  }
  return parseReplyEvents(res.body);
}
