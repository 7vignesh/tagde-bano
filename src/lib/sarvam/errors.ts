export type SarvamService = "config" | "stt" | "chat" | "tts";

export type SarvamErrorKind =
  | "missing_credentials"
  | "invalid_config"
  | "auth"
  | "insufficient_credits"
  | "rate_limit"
  | "model_unavailable"
  | "bad_request"
  | "server"
  | "network"
  | "timeout"
  | "aborted"
  | "invalid_response";

export interface SarvamErrorInit {
  service: SarvamService;
  kind: SarvamErrorKind;
  message: string;
  status?: number;
  requestId?: string;
  code?: string;
  retryAfterSeconds?: number;
}

/** Error whose message is already sanitized. Safe to log and to show. */
export class SarvamError extends Error {
  readonly service: SarvamService;
  readonly kind: SarvamErrorKind;
  readonly status?: number;
  readonly requestId?: string;
  readonly code?: string;
  readonly retryAfterSeconds?: number;

  constructor(init: SarvamErrorInit) {
    super(init.message);
    this.name = "SarvamError";
    this.service = init.service;
    this.kind = init.kind;
    this.status = init.status;
    this.requestId = init.requestId;
    this.code = init.code;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

const PATTERNS: RegExp[] = [
  /Bearer\s+[^\s"']+/gi,
  /(api-subscription-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
  /\bsk_[A-Za-z0-9_-]{8,}/g,
];

/** Removes known secrets and credential-shaped strings from text. */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[REDACTED]");
  }
  out = out.replace(PATTERNS[0], "Bearer [REDACTED]");
  out = out.replace(PATTERNS[1], "$1[REDACTED]");
  out = out.replace(PATTERNS[2], "[REDACTED]");
  return out;
}
