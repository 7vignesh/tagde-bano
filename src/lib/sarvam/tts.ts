import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { SarvamError } from "./errors";
import { parseResponse, sarvamPost, type RequestOptions, type ResponseMeta } from "./http";
import type { LanguageCode } from "./languages";
import { wavDurationSeconds } from "./audio";

export const TTS_MAX_CHARS = 2500;

export interface SynthesizeInput {
  /** 1 to 2,500 characters. Write Indic words in native script for best quality. */
  text: string;
  language: LanguageCode;
  /** Overrides config.ttsSpeaker. Must match the TTS model. */
  speaker?: string;
  /** 0.5 to 2.0, default 1.0. */
  pace?: number;
}

export interface SynthesizeResult {
  /** WAV audio. */
  audio: Uint8Array;
  mimeType: "audio/wav";
  durationSeconds?: number;
  model: string;
  meta: ResponseMeta;
}

const responseSchema = z.object({
  request_id: z.string().nullish(),
  audios: z.array(z.string()).min(1),
});

export async function synthesize(
  config: SarvamConfig,
  input: SynthesizeInput,
  options: RequestOptions = {},
): Promise<SynthesizeResult> {
  if (input.text.length < 1 || input.text.length > TTS_MAX_CHARS) {
    throw new SarvamError({
      service: "tts",
      kind: "bad_request",
      message: `TTS text must be 1 to ${TTS_MAX_CHARS} characters.`,
    });
  }
  const speaker = input.speaker ?? config.ttsSpeaker;
  const body = {
    text: input.text,
    language_code: input.language,
    model: config.ttsModel,
    ...(speaker ? { speaker } : {}),
    ...(input.pace !== undefined ? { pace: input.pace } : {}),
    output_audio_codec: "wav",
  };

  const { json, meta } = await sarvamPost(
    config,
    "tts",
    "/text-to-speech",
    { body: JSON.stringify(body), headers: { "content-type": "application/json" } },
    { defaultTimeoutMs: 30_000, ...options },
  );
  const parsed = parseResponse("tts", responseSchema, json, meta.status);
  const audio = new Uint8Array(Buffer.from(parsed.audios.join(""), "base64"));
  if (audio.length === 0) {
    throw new SarvamError({
      service: "tts",
      kind: "invalid_response",
      status: meta.status,
      message: "Sarvam TTS returned empty audio.",
    });
  }
  return {
    audio,
    mimeType: "audio/wav",
    durationSeconds: wavDurationSeconds(audio),
    model: config.ttsModel,
    meta: { ...meta, requestId: parsed.request_id ?? undefined },
  };
}
