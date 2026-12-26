"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function JudgeAccess() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <main className="gym-app grid min-h-dvh place-items-center p-6">
      <form
        className="flex max-w-sm flex-col gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          const form = event.currentTarget;
          try {
            const code = new FormData(form).get("code");
            const response = await fetch("/api/judge", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ code }),
            });
            if (!response.ok) throw new Error((await response.json()).error);
            form.reset();
            router.replace("/");
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not open the demo.");
            setBusy(false);
          }
        }}
      >
        <h1 className="text-2xl font-bold">Tagde Bano judge access</h1>
        <p>Your access lasts one hour in this browser.</p>
        <label htmlFor="code">Private access code</label>
        <input
          id="code"
          name="code"
          type="password"
          autoComplete="off"
          required
          maxLength={256}
          className="rounded border p-3"
        />
        <button disabled={busy} className="rounded border p-3">
          {busy ? "Opening…" : "Open the demo"}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
