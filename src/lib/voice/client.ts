import type { LanguageCode } from "@/lib/sarvam/languages";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Error from our own API routes. `message` is safe to show. */
export class ApiError extends Error {}

async function ensureOk(res: Response): Promise<Response> {
  if (res.ok) return res;
  const body = await res.json().catch(() => undefined);
  throw new ApiError(body?.error?.message ?? "Something went wrong. Try again.");
}

export async function transcribeAudio(
  audio: Blob,
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<string> {
  const form = new FormData();
  form.append("audio", audio, `audio.${extensionFor(audio.type)}`);
  form.append("language", language);
  const res = await ensureOk(
    await fetch("/api/transcribe", { method: "POST", body: form, signal }),
  );
  return (await res.json()).transcript as string;
}

export async function askCharacter(
  messages: ChatTurn[],
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<string> {
  const res = await ensureOk(
    await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages, language }),
      signal,
    }),
  );
  return (await res.json()).reply as string;
}

export async function speak(
  text: string,
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await ensureOk(
    await fetch("/api/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, language }),
      signal,
    }),
  );
  return res.blob();
}

export function extensionFor(mimeType: string): string {
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("ogg")) return "ogg";
  return "webm";
}

/** Keeps the request small: only the most recent turns go to the model. */
export function recentTurns(turns: ChatTurn[], max = 10): ChatTurn[] {
  return turns.slice(-max);
}
