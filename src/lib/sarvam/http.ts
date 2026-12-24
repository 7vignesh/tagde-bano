import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { SarvamError, redact, type SarvamErrorKind, type SarvamService } from "./errors";

export const SARVAM_BASE_URL = "https://api.sarvam.ai";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
  /** Caller cancellation. */
  signal?: AbortSignal;
  /** Overrides the per-service default timeout. */
  timeoutMs?: number;
  /** Injected in tests. Defaults to global fetch. */
  fetch?: FetchLike;
}

export interface ResponseMeta {
  status: number;
  latencyMs: number;
  requestId?: string;
}

const errorBody = z.object({
  error: z.object({
    message: z.string().optional(),
    code: z.string().optional(),
    request_id: z.string().nullish(),
  }),
});

const MAX_UPSTREAM_MESSAGE = 200;

function kindForStatus(status: number): SarvamErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "insufficient_credits";
  if (status === 429) return "rate_limit";
  if (status === 404) return "model_unavailable";
  if (status >= 500) return "server";
  return "bad_request";
}

/**
 * One POST to Sarvam. No retries. Returns the parsed JSON body of a 2xx
 * response, or throws a sanitized SarvamError.
 */
export async function sarvamPost(
  config: SarvamConfig,
  service: Exclude<SarvamService, "config">,
  path: string,
  payload: { body: string | FormData; headers?: Record<string, string> },
  options: RequestOptions & { defaultTimeoutMs: number },
): Promise<{ json: unknown; meta: ResponseMeta }> {
  const secrets = [config.apiKey];
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? options.defaultTimeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const started = performance.now();

  let status: number;
  let text: string;
  let retryAfter: string | null;
  try {
    const res = await doFetch(`${SARVAM_BASE_URL}${path}`, {
      method: "POST",
      headers: { "api-subscription-key": config.apiKey, ...payload.headers },
      body: payload.body,
      signal,
    });
    status = res.status;
    retryAfter = res.headers.get("retry-after");
    text = await res.text();
  } catch {
    if (options.signal?.aborted) {
      throw new SarvamError({ service, kind: "aborted", message: "Request was cancelled." });
    }
    if (timeoutSignal.aborted) {
      throw new SarvamError({ service, kind: "timeout", message: "Sarvam request timed out." });
    }
    throw new SarvamError({
      service,
      kind: "network",
      message: "Could not reach Sarvam (network error).",
    });
  }
  const latencyMs = Math.round(performance.now() - started);

  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }

  if (status < 200 || status >= 300) {
    const parsed = errorBody.safeParse(json);
    const err = parsed.success ? parsed.data.error : undefined;
    const upstream = err?.message
      ? redact(err.message, secrets).slice(0, MAX_UPSTREAM_MESSAGE)
      : undefined;
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    throw new SarvamError({
      service,
      kind: kindForStatus(status),
      status,
      code: err?.code,
      requestId: err?.request_id ?? undefined,
      retryAfterSeconds: Number.isFinite(seconds) ? seconds : undefined,
      message: `Sarvam ${service} request failed (HTTP ${status})${upstream ? `: ${upstream}` : ""}`,
    });
  }

  if (json === undefined) {
    throw new SarvamError({
      service,
      kind: "invalid_response",
      status,
      message: "Sarvam returned a response that is not valid JSON.",
    });
  }
  return { json, meta: { status, latencyMs } };
}

/** Validates a 2xx body against a schema, throwing a sanitized error on mismatch. */
export function parseResponse<T>(
  service: Exclude<SarvamService, "config">,
  schema: z.ZodType<T>,
  json: unknown,
  status: number,
): T {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new SarvamError({
      service,
      kind: "invalid_response",
      status,
      message: "Sarvam returned a response in an unexpected shape.",
    });
  }
  return parsed.data;
}
