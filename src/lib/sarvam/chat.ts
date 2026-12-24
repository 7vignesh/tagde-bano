import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { buildSystemPrompt } from "@/lib/character/system-prompt";
import { SarvamError } from "./errors";
import { parseResponse, sarvamPost, type RequestOptions, type ResponseMeta } from "./http";
import type { LanguageCode } from "./languages";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatInput {
  /** Conversation so far, ending with a user message. */
  messages: ChatMessage[];
  language: LanguageCode;
  /** Replaces the default persona prompt for this request. */
  system?: string;
  /** Defaults to 200: replies are meant to be one or two spoken sentences. */
  maxTokens?: number;
  temperature?: number;
}

export interface ChatResult {
  reply: string;
  finishReason: string;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
  model: string;
  meta: ResponseMeta;
}

const responseSchema = z.object({
  id: z.string().nullish(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish() }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      total_tokens: z.number(),
    })
    .nullish(),
});

export async function chat(
  config: SarvamConfig,
  input: ChatInput,
  options: RequestOptions = {},
): Promise<ChatResult> {
  const body = {
    model: config.chatModel,
    messages: [
      { role: "system", content: input.system ?? buildSystemPrompt(input.language) },
      ...input.messages,
    ],
    max_tokens: input.maxTokens ?? 200,
    temperature: input.temperature ?? 0.8,
    stream: false,
  };

  const { json, meta } = await sarvamPost(
    config,
    "chat",
    "/v2/chat/completions",
    { body: JSON.stringify(body), headers: { "content-type": "application/json" } },
    { defaultTimeoutMs: 30_000, ...options },
  );
  const parsed = parseResponse("chat", responseSchema, json, meta.status);
  const choice = parsed.choices[0];
  const reply = choice.message.content?.trim();
  if (!reply) {
    throw new SarvamError({
      service: "chat",
      kind: "invalid_response",
      status: meta.status,
      message: "Sarvam chat returned an empty reply.",
    });
  }
  return {
    reply,
    finishReason: choice.finish_reason ?? "unknown",
    usage: parsed.usage
      ? {
          promptTokens: parsed.usage.prompt_tokens,
          completionTokens: parsed.usage.completion_tokens,
          totalTokens: parsed.usage.total_tokens,
        }
      : undefined,
    model: config.chatModel,
    meta: { ...meta, requestId: parsed.id ?? undefined },
  };
}
