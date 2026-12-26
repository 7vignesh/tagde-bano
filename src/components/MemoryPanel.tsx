"use client";

import { useState } from "react";
import { forgetMe, setHealthConsent, updateMemory, type MeState } from "@/lib/voice/client";

/** Streak line plus a small "what I remember" disclosure with consent and forget controls. */
export function MemoryPanel({ me, onChange }: { me: MeState; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<number>();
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

  return (
    <details name="gym-tools" className="group w-full max-w-md text-sm">
      <summary className="mx-auto w-fit cursor-pointer list-none rounded-full px-3 py-1 text-white/75 hover:text-white focus-visible:outline-2 focus-visible:outline-white [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="mr-1 inline-block transition-transform group-open:rotate-90"
        >
          ›
        </span>
        Bro&apos;s notes on you
      </summary>
      <div className="mt-2 flex max-h-[35dvh] flex-col gap-3 overflow-y-auto rounded-2xl bg-black/70 p-4 text-left text-white backdrop-blur">
        {me.memories.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Things Tagde Bano remembers">
            {me.memories.map((m) => (
              <li key={m.id} className="rounded-lg bg-white/15 px-2.5 py-1">
                {editing === m.id ? (
                  <form
                    aria-label="Correct a remembered note"
                    className="flex flex-wrap gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const content = String(
                        new FormData(event.currentTarget).get("content") ?? "",
                      ).trim();
                      void run(async () => {
                        await updateMemory(m.id, content);
                        setEditing(undefined);
                      });
                    }}
                  >
                    <label className="sr-only" htmlFor={`note-${m.id}`}>
                      Remembered note
                    </label>
                    <input
                      id={`note-${m.id}`}
                      name="content"
                      defaultValue={m.content}
                      maxLength={200}
                      required
                      className="min-w-0 flex-1 rounded bg-black/60 p-2"
                    />
                    <button type="submit" disabled={busy} className="min-h-11 px-2">
                      Save
                    </button>
                    <button type="button" disabled={busy} onClick={() => setEditing(undefined)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    {m.content}{" "}
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Correct note: ${m.content}`}
                      onClick={() => setEditing(m.id)}
                      className="min-h-11 px-2 underline"
                    >
                      Correct
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-white/80">
            Nothing yet. Tell him about your routine and he&apos;ll remember.
          </p>
        )}
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-orange-500"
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-white/60">Saved in this browser only.</p>
          <button
            type="button"
            disabled={busy}
            className="rounded-full border border-white/40 px-3 py-1 hover:bg-white/10 disabled:opacity-50"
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
        </div>
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
