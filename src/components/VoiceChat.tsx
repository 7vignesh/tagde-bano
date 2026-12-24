"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MemoryPanel } from "@/components/MemoryPanel";
import { LANGUAGES, type LanguageCode } from "@/lib/sarvam/languages";
import {
  askCharacter,
  getMe,
  recentTurns,
  speak,
  transcribeAudio,
  type ChatTurn,
  type MeState,
} from "@/lib/voice/client";

type Phase = "idle" | "recording" | "thinking" | "speaking";

const LABEL: Record<Phase, string> = {
  idle: "Tap the mic and talk",
  recording: "Listening... tap to send",
  thinking: "Thinking...",
  speaking: "Speaking... tap to stop",
};

export function VoiceChat() {
  const [language, setLanguage] = useState<LanguageCode>("hi-IN");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string>();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const recorder = useRef<MediaRecorder>(undefined);
  const abort = useRef<AbortController>(undefined);
  const audioEl = useRef<HTMLAudioElement>(undefined);
  const audioUrl = useRef<string>(undefined);
  const [me, setMe] = useState<MeState>();

  const refreshMe = useCallback(
    () =>
      getMe()
        .then(setMe)
        .catch(() => setMe(undefined)),
    [],
  );

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  function stopPlayback() {
    audioEl.current?.pause();
    audioEl.current = undefined;
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = undefined;
  }

  useEffect(
    () => () => {
      abort.current?.abort();
      stopPlayback();
      const rec = recorder.current;
      if (rec?.state === "recording") {
        rec.onstop = null;
        rec.stream.getTracks().forEach((t) => t.stop());
        rec.stop();
      }
    },
    [],
  );

  async function startRecording() {
    setError(undefined);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError("Microphone access was blocked. Allow it in the browser and try again.");
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      void respond(new Blob(chunks, { type: rec.mimeType }));
    };
    recorder.current = rec;
    rec.start();
    setPhase("recording");
  }

  async function respond(audio: Blob) {
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setPhase("thinking");
    try {
      const said = (await transcribeAudio(audio, language, signal)).trim();
      if (!said) {
        setError("I did not catch that. Try again.");
        return;
      }
      const history = recentTurns([...turns, { role: "user", content: said }]);
      setTurns(history);
      const reply = await askCharacter(history, language, signal);
      setTurns([...history, { role: "assistant", content: reply }]);
      const wav = await speak(reply, language, signal);
      await play(wav, signal);
      // Memory is written server-side after the reply, so refresh once playback ends.
      void refreshMe();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (!signal.aborted) setPhase("idle");
    }
  }

  function play(blob: Blob, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      stopPlayback();
      const url = URL.createObjectURL(blob);
      const el = new Audio(url);
      audioUrl.current = url;
      audioEl.current = el;
      el.onended = () => resolve();
      el.onerror = () => {
        if (!signal.aborted) setError("Could not play the audio.");
        resolve();
      };
      setPhase("speaking");
      el.play().catch(() => {
        if (!signal.aborted) setError("Audio playback was blocked by the browser.");
        resolve();
      });
    });
  }

  function onMic() {
    if (phase === "idle") void startRecording();
    else if (phase === "recording") recorder.current?.stop();
    else if (phase === "speaking") {
      abort.current?.abort();
      stopPlayback();
      setPhase("idle");
    }
  }

  const last = turns[turns.length - 1];
  return (
    <div className="flex w-full max-w-md flex-col items-center gap-6">
      <label className="flex items-center gap-2 text-sm">
        Language
        <select
          className="rounded border border-current bg-transparent px-2 py-1"
          value={language}
          disabled={phase !== "idle"}
          onChange={(e) => setLanguage(e.target.value as LanguageCode)}
        >
          {Object.entries(LANGUAGES).map(([code, name]) => (
            <option key={code} value={code} className="text-black">
              {name}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        onClick={onMic}
        disabled={phase === "thinking"}
        aria-pressed={phase === "recording"}
        className="h-24 w-24 rounded-full border-4 border-current text-lg font-bold focus-visible:outline-4 focus-visible:outline-offset-4 disabled:opacity-50"
      >
        {phase === "recording" ? "Stop" : "Mic"}
      </button>

      <p role="status" aria-live="polite" className="text-sm">
        {LABEL[phase]}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {me && <MemoryPanel me={me} onChange={refreshMe} />}
      {last && (
        <p className="text-center text-lg" aria-live="polite">
          {last.content}
        </p>
      )}
    </div>
  );
}
