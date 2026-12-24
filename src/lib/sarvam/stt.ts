import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { parseResponse, sarvamPost, type RequestOptions, type ResponseMeta } from "./http";
import type { LanguageCode } from "./languages";

export type SttMode = "transcribe" | "translate" | "verbatim" | "translit" | "codemix";

export interface TranscribeInput {
  /** Audio up to 30 seconds. WAV, MP3, OGG, WebM and others are accepted. */
  audio: Blob;
  /** Include a file extension matching the audio format. */
  filename?: string;
  /** Omit to let Sarvam detect the language. */
  language?: LanguageCode;
  /** Defaults to codemix: English words in Latin, Indic words in native script. */
  mode?: SttMode;
}

export interface TranscribeResult {
  transcript: string;
  languageCode: string | null;
  model: string;
  meta: ResponseMeta;
}

const responseSchema = z.object({
  request_id: z.string().nullish(),
  transcript: z.string(),
  language_code: z.string().nullish(),
});

export async function transcribe(
  config: SarvamConfig,
  input: TranscribeInput,
  options: RequestOptions = {},
): Promise<TranscribeResult> {
  // Sarvam rejects MIME parameters such as "audio/webm;codecs=opus" (what
  // browsers record) with HTTP 400, so send only the base type.
  const baseType = input.audio.type.split(";")[0].trim();
  const audio =
    baseType === input.audio.type ? input.audio : new Blob([input.audio], { type: baseType });
  const form = new FormData();
  form.append("file", audio, input.filename ?? "audio.wav");
  form.append("model", config.sttModel);
  form.append("mode", input.mode ?? "codemix");
  form.append("language_code", input.language ?? "unknown");

  const { json, meta } = await sarvamPost(
    config,
    "stt",
    "/speech-to-text",
    { body: form },
    { defaultTimeoutMs: 30_000, ...options },
  );
  const body = parseResponse("stt", responseSchema, json, meta.status);
  return {
    transcript: body.transcript,
    languageCode: body.language_code ?? null,
    model: config.sttModel,
    meta: { ...meta, requestId: body.request_id ?? undefined },
  };
}
