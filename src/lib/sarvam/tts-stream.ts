import type { SarvamConfig } from "@/lib/config/env";
import { SarvamError } from "./errors";
import { sarvamPostStream, type RequestOptions } from "./http";
import type { LanguageCode } from "./languages";

/** The stream endpoint accepts up to 3,500 characters; replies are far shorter. */
export const TTS_STREAM_MAX_CHARS = 3500;

/**
 * Streams MP3 speech for one sentence from POST /text-to-speech/stream, so
 * playback can start before synthesis finishes. Same model, speaker and
 * language as synthesize().
 */
export async function synthesizeStream(
  config: SarvamConfig,
  input: { text: string; language: LanguageCode; speaker?: string },
  options: RequestOptions = {},
): Promise<{ body: ReadableStream<Uint8Array>; mimeType: "audio/mpeg" }> {
  if (input.text.length < 1 || input.text.length > TTS_STREAM_MAX_CHARS) {
    throw new SarvamError({
      service: "tts",
      kind: "bad_request",
      message: `TTS text must be 1 to ${TTS_STREAM_MAX_CHARS} characters.`,
    });
  }
  const speaker = input.speaker ?? config.ttsSpeaker;
  const { body } = await sarvamPostStream(
    config,
    "tts",
    "/text-to-speech/stream",
    {
      body: JSON.stringify({
        text: input.text,
        language_code: input.language,
        model: config.ttsModel,
        ...(speaker ? { speaker } : {}),
        output_audio_codec: "mp3",
      }),
      headers: { "content-type": "application/json" },
    },
    { defaultTimeoutMs: 30_000, ...options },
  );
  return { body, mimeType: "audio/mpeg" };
}
