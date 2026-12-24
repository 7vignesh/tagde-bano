import type { SarvamConfig } from "@/lib/config/env";
import type { FetchLike } from "@/lib/sarvam/http";

export const FAKE_KEY = "sk_test_FAKEKEY1234567890";

export const config: SarvamConfig = {
  apiKey: FAKE_KEY,
  sttModel: "saaras:v4",
  chatModel: "sarvam-105b-conversations",
  ttsModel: "bulbul:v4-flash",
};

export interface Captured {
  url: string;
  init: RequestInit;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Fake fetch that records the call and returns the given response. */
export function mockFetch(respond: () => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return respond();
  };
  return { fetch, calls };
}

/** Fake fetch that never answers until its signal aborts. */
export function hangingFetch(): FetchLike {
  return (_url, init) =>
    new Promise((_resolve, reject) => {
      const abort = () => reject(new DOMException("aborted", "AbortError"));
      if (init?.signal?.aborted) return abort();
      init?.signal?.addEventListener("abort", abort);
    });
}

export function header(call: Captured, name: string): string | undefined {
  const h = call.init.headers as Record<string, string>;
  return h[name];
}
