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

function requestSignal(options: RequestOptions & { defaultTimeoutMs: number }) {
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? options.defaultTimeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  return { signal, timeoutSignal };
}

/** Cancellation, timeout or network failure, in that order of precedence. */
export function transportError(
  service: Exclude<SarvamService, "config">,
  caller: AbortSignal | undefined,
  timeout: AbortSignal,
): SarvamError {
  if (caller?.aborted) {
    return new SarvamError({ service, kind: "aborted", message: "Request was cancelled." });
  }
  if (timeout.aborted) {
    return new SarvamError({ service, kind: "timeout", message: "Sarvam request timed out." });
  }
  return new SarvamError({
    service,
    kind: "network",
    message: "Could not reach Sarvam (network error).",
  });
}

function httpError(
  service: Exclude<SarvamService, "config">,
  status: number,
  json: unknown,
  retryAfter: string | null,
  secrets: string[],
): SarvamError {
  const parsed = errorBody.safeParse(json);
  const err = parsed.success ? parsed.data.error : undefined;
  const upstream = err?.message
    ? redact(err.message, secrets).slice(0, MAX_UPSTREAM_MESSAGE)
    : undefined;
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  return new SarvamError({
    service,
    kind: kindForStatus(status),
    status,
    code: err?.code,
    requestId: err?.request_id ?? undefined,
    retryAfterSeconds: Number.isFinite(seconds) ? seconds : undefined,
    message: `Sarvam ${service} request failed (HTTP ${status})${upstream ? `: ${upstream}` : ""}`,
  });
}

/**
 * POST that returns the response body as a stream once a 2xx status arrives.
 * Non-2xx responses throw the same sanitized errors as sarvamPost. The
 * timeout covers the whole exchange, including reading the body.
 */
export async function sarvamPostStream(
  config: SarvamConfig,
  service: Exclude<SarvamService, "config">,
  path: string,
  payload: { body: string; headers?: Record<string, string> },
  options: RequestOptions & { defaultTimeoutMs: number },
): Promise<{
  body: ReadableStream<Uint8Array>;
  meta: ResponseMeta;
  /** Maps a failure while reading the body to a sanitized error. */
  readError: () => SarvamError;
}> {
  const { signal, timeoutSignal } = requestSignal(options);
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const started = performance.now();
  let res: Response;
  try {
    res = await doFetch(`${SARVAM_BASE_URL}${path}`, {
      method: "POST",
      headers: { "api-subscription-key": config.apiKey, ...payload.headers },
      body: payload.body,
      signal,
    });
  } catch {
    throw transportError(service, options.signal, timeoutSignal);
  }
  if (res.status < 200 || res.status >= 300 || !res.body) {
    let json: unknown;
    try {
      json = JSON.parse(await res.text());
    } catch {
      json = undefined;
    }
    if (res.status >= 200 && res.status < 300) {
      throw new SarvamError({
        service,
        kind: "invalid_response",
        status: res.status,
        message: "Sarvam returned an empty stream.",
      });
    }
    throw httpError(service, res.status, json, res.headers.get("retry-after"), [config.apiKey]);
  }
  return {
    body: res.body,
    meta: { status: res.status, latencyMs: Math.round(performance.now() - started) },
    readError: () => transportError(service, options.signal, timeoutSignal),
  };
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
  const { signal, timeoutSignal } = requestSignal(options);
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
    throw transportError(service, options.signal, timeoutSignal);
  }
  const latencyMs = Math.round(performance.now() - started);

  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }

  if (status < 200 || status >= 300) throw httpError(service, status, json, retryAfter, secrets);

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
