import { isGesture, type Gesture } from "@/lib/character/gestures";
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
): Promise<{ reply: string; gesture: Gesture }> {
  const res = await ensureOk(
    await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages, language, timeZone: browserTimeZone() }),
      signal,
    }),
  );
  const body = await res.json();
  return { reply: body.reply as string, gesture: isGesture(body.gesture) ? body.gesture : "talk" };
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

/** IANA zone of this browser, used to decide which day a gym visit counts for. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export type { Habit } from "@/lib/habit/summary";
import type { Habit } from "@/lib/habit/summary";

export interface MeState {
  enabled: boolean;
  healthConsent: boolean;
  memories: { id: number; content: string; category: string }[];
  habit: Habit | null;
}

export type PlanChange =
  | { action: "plan"; date: string; kind: "workout" | "rest"; focus?: string; time?: string }
  | { action: "clear-plan"; date: string }
  | { action: "check-in"; date: string }
  | { action: "undo-check-in"; date: string };

/** Saves a plan or check-in and returns the updated habit. */
export async function changePlan(change: PlanChange): Promise<Habit> {
  const res = await ensureOk(
    await fetch("/api/plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ timeZone: browserTimeZone() ?? "Asia/Kolkata", change }),
    }),
  );
  return (await res.json()).habit as Habit;
}

export async function getMe(signal?: AbortSignal): Promise<MeState> {
  const tz = browserTimeZone();
  const res = await ensureOk(
    await fetch(`/api/me${tz ? `?tz=${encodeURIComponent(tz)}` : ""}`, {
      signal,
      cache: "no-store",
    }),
  );
  return res.json();
}

export async function setHealthConsent(healthConsent: boolean): Promise<void> {
  await ensureOk(
    await fetch("/api/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ healthConsent }),
    }),
  );
}

export async function updateMemory(memoryId: number, content: string): Promise<void> {
  await ensureOk(
    await fetch("/api/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId, content }),
    }),
  );
}

export async function forgetMe(): Promise<void> {
  await ensureOk(await fetch("/api/me", { method: "DELETE" }));
}
