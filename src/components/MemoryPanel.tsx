"use client";

import { useState } from "react";
import { forgetMe, setHealthConsent, type MeState } from "@/lib/voice/client";

/** Streak line plus a small "what I remember" disclosure with consent and forget controls. */
export function MemoryPanel({ me, onChange }: { me: MeState; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Shown immediately on click; cleared once the server state has been refetched.
  const [pendingConsent, setPendingConsent] = useState<boolean>();
  if (!me.enabled) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
      setPendingConsent(undefined);
    }
  }

  const habit = me.habit;
  const streakLine =
    habit && habit.totalVisits > 0
      ? `Streak: ${habit.streak} day${habit.streak === 1 ? "" : "s"}${habit.visitedToday ? " (today done)" : ""}`
      : undefined;

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-2 text-sm">
      {streakLine && <p>{streakLine}</p>}
      <details className="w-full text-left">
        <summary className="cursor-pointer text-center">What Tagde Bano remembers</summary>
        <div className="mt-2 flex flex-col gap-3">
          {me.memories.length ? (
            <ul className="list-disc pl-5">
              {me.memories.map((m) => (
                <li key={m.id}>{m.content}</li>
              ))}
            </ul>
          ) : (
            <p>Nothing yet.</p>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={pendingConsent ?? me.healthConsent}
              disabled={busy}
              onChange={(e) => {
                const on = e.target.checked;
                setPendingConsent(on);
                void run(() => setHealthConsent(on));
              }}
            />
            <span>
              Remember health details I mention, such as injuries. Off by default. Turning it off
              deletes them.
            </span>
          </label>
          <button
            type="button"
            disabled={busy}
            className="self-start rounded border border-current px-3 py-1 disabled:opacity-50"
            onClick={() => {
              if (
                window.confirm("Forget everything, including your streak? This cannot be undone.")
              ) {
                void run(forgetMe);
              }
            }}
          >
            Forget me
          </button>
          <p className="opacity-70">
            Memory is tied to this browser only. Clearing cookies or switching devices starts fresh.
          </p>
          {error && (
            <p role="alert" className="text-red-600">
              {error}
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
