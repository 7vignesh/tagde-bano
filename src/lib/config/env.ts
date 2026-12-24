import { z } from "zod";
import { SarvamError } from "@/lib/sarvam/errors";

export const DEFAULT_STT_MODEL = "saaras:v4";
export const DEFAULT_CHAT_MODEL = "sarvam-105b-conversations";
export const DEFAULT_TTS_MODEL = "bulbul:v4-flash";

export interface SarvamConfig {
  apiKey: string;
  sttModel: string;
  chatModel: string;
  ttsModel: string;
  /** Optional. When unset the request omits `speaker` and Sarvam uses the model default. */
  ttsSpeaker?: string;
}

// Blank values in .env files arrive as "", treat them as unset.
const optionalText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().optional(),
);

const schema = z.object({
  SARVAM_API_KEY: optionalText,
  SARVAM_STT_MODEL: optionalText,
  SARVAM_CHAT_MODEL: optionalText,
  SARVAM_TTS_MODEL: optionalText,
  SARVAM_TTS_SPEAKER: optionalText,
});

/**
 * Reads and validates Sarvam settings. Server-side only: never import this
 * from a client component. Errors name variables, never their values.
 */
export function loadSarvamConfig(
  env: Record<string, string | undefined> = process.env,
): SarvamConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new SarvamError({
      service: "config",
      kind: "invalid_config",
      message: `Invalid environment variables: ${names.join(", ")}`,
    });
  }
  const v = parsed.data;
  if (!v.SARVAM_API_KEY) {
    throw new SarvamError({
      service: "config",
      kind: "missing_credentials",
      message: "SARVAM_API_KEY is not set. Add it to .env.local (see .env.example).",
    });
  }
  return {
    apiKey: v.SARVAM_API_KEY,
    sttModel: v.SARVAM_STT_MODEL ?? DEFAULT_STT_MODEL,
    chatModel: v.SARVAM_CHAT_MODEL ?? DEFAULT_CHAT_MODEL,
    ttsModel: v.SARVAM_TTS_MODEL ?? DEFAULT_TTS_MODEL,
    ttsSpeaker: v.SARVAM_TTS_SPEAKER,
  };
}
