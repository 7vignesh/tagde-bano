import { z } from "zod";
import { SarvamError, type SarvamErrorKind } from "@/lib/sarvam/errors";
import { LANGUAGES, type LanguageCode } from "@/lib/sarvam/languages";

export const languageSchema = z.enum(Object.keys(LANGUAGES) as [LanguageCode, ...LanguageCode[]]);

const STATUS: Record<SarvamErrorKind, number> = {
  missing_credentials: 500,
  invalid_config: 500,
  auth: 502,
  insufficient_credits: 502,
  rate_limit: 429,
  model_unavailable: 502,
  bad_request: 400,
  server: 502,
  network: 502,
  timeout: 504,
  aborted: 499,
  invalid_response: 502,
};

/** Fixed, user-safe text. Upstream messages and user content are never echoed. */
const MESSAGE: Record<SarvamErrorKind, string> = {
  missing_credentials: "The server is not configured with a Sarvam API key.",
  invalid_config: "The server configuration is invalid.",
  auth: "The speech service rejected the server credentials.",
  insufficient_credits: "The speech service has no credits left.",
  rate_limit: "Too many requests. Try again in a moment.",
  model_unavailable: "A required speech model is unavailable.",
  bad_request: "The request was not accepted.",
  server: "The speech service had an error. Try again.",
  network: "Could not reach the speech service.",
  timeout: "The speech service took too long. Try again.",
  aborted: "Request cancelled.",
  invalid_response: "The speech service sent an unexpected response.",
};

/** Kind and user-safe message for any error, for streamed responses that cannot change status. */
export function publicError(error: unknown): { kind: string; message: string } {
  if (error instanceof SarvamError) return { kind: error.kind, message: MESSAGE[error.kind] };
  return { kind: "internal", message: "Something went wrong." };
}

export function errorResponse(error: unknown): Response {
  if (error instanceof SarvamError) {
    return Response.json(
      { error: { kind: error.kind, message: MESSAGE[error.kind] } },
      { status: STATUS[error.kind] },
    );
  }
  return Response.json(
    { error: { kind: "internal", message: "Something went wrong." } },
    { status: 500 },
  );
}

export function invalidRequest(message: string): Response {
  return Response.json({ error: { kind: "invalid_request", message } }, { status: 400 });
}
