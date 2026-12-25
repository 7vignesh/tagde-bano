import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { buildSystemPrompt } from "@/lib/character/system-prompt";
import type { ChatInput } from "./chat";
import { SarvamError } from "./errors";
import { sarvamPostStream, type RequestOptions } from "./http";

const chunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
});

/** An SSE `data:` payload that reports an error instead of a chunk. */
const streamErrorSchema = z.object({ error: z.object({ message: z.string().optional() }) });

/**
 * Streams a chat completion (`stream: true`) and yields reply text as it
 * arrives. Same request as chat(), so the model, prompt and limits match.
 * Throws a sanitized SarvamError on HTTP errors, mid-stream errors,
 * malformed events, cancellation and timeout. Never retries.
 */
export async function* chatStream(
  config: SarvamConfig,
  input: ChatInput,
  options: RequestOptions = {},
): AsyncGenerator<string, void, undefined> {
  const body = {
    model: config.chatModel,
    messages: [
      { role: "system", content: input.system ?? buildSystemPrompt(input.language) },
      ...input.messages,
    ],
    max_tokens: input.maxTokens ?? 200,
    temperature: input.temperature ?? 0.8,
    stream: true,
  };
  const { body: stream, readError } = await sarvamPostStream(
    config,
    "chat",
    "/v2/chat/completions",
    { body: JSON.stringify(body), headers: { "content-type": "application/json" } },
    { defaultTimeoutMs: 30_000, ...options },
  );

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done = false;
  try {
    while (!done) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        throw readError();
      }
      if (chunk.done) {
        buffer += decoder.decode();
        done = true;
      } else {
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      // SSE events end at a newline; keep any partial line for the next read.
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : (lines.pop() ?? "");
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch {
          throw invalid("Sarvam chat stream sent a malformed event.");
        }
        if (streamErrorSchema.safeParse(json).success) {
          throw new SarvamError({
            service: "chat",
            kind: "server",
            message: "Sarvam chat stream reported an error.",
          });
        }
        const parsed = chunkSchema.safeParse(json);
        if (!parsed.success) throw invalid("Sarvam chat stream sent an unexpected event.");
        const text = parsed.data.choices[0]?.delta?.content;
        if (text) yield text;
      }
    }
  } finally {
    // Stops the upstream download if the consumer stops early (interruption).
    reader.cancel().catch(() => {});
  }
}

function invalid(message: string): SarvamError {
  return new SarvamError({ service: "chat", kind: "invalid_response", message });
}
