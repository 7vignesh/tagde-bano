"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GymStage } from "@/components/GymStage";
import { MemoryPanel } from "@/components/MemoryPanel";
import type { Gesture } from "@/lib/character/gestures";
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
import { meterFor, type LevelMeter } from "@/lib/voice/level-meter";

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
  const [gesture, setGesture] = useState<Gesture>("talk");
  const meter = useRef<LevelMeter>(undefined);
  const readLevel = useCallback(() => meter.current?.read() ?? 0, []);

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
    meter.current?.close();
    meter.current = undefined;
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
      const { reply, gesture } = await askCharacter(history, language, signal);
      setTurns([...history, { role: "assistant", content: reply }]);
      setGesture(gesture);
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
      meter.current = meterFor(el);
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
    <div className="relative flex min-h-dvh w-full flex-col overflow-hidden text-white">
      <GymStage state={{ mood: phase === "recording" ? "listening" : phase, gesture, readLevel }} />

      <header className="relative z-10 flex items-center justify-between gap-4 p-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Tagde Bano</h1>
          <p className="text-sm text-white/80">Your gym bro who makes sure you show up.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only sm:not-sr-only">Language</span>
          <select
            aria-label="Language"
            className="rounded-lg border border-white/40 bg-black/50 px-2 py-1.5 backdrop-blur"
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
      </header>

      <div className="flex-1" />

      <section className="relative z-10 flex flex-col items-center gap-4 bg-gradient-to-t from-black/85 via-black/60 to-transparent px-4 pt-16 pb-6">
        {last && (
          <p
            className="max-w-xl rounded-2xl bg-white/95 px-4 py-3 text-center text-lg text-neutral-900 shadow-lg"
            aria-live="polite"
          >
            {last.content}
          </p>
        )}
        <p role="status" aria-live="polite" className="text-sm text-white/90">
          {LABEL[phase]}
        </p>
        {error && (
          <p role="alert" className="rounded-lg bg-red-600/90 px-3 py-1.5 text-sm text-white">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={onMic}
          disabled={phase === "thinking"}
          aria-pressed={phase === "recording"}
          className={`h-24 w-24 rounded-full border-4 text-lg font-bold shadow-xl transition-colors focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white disabled:opacity-50 ${
            phase === "recording"
              ? "animate-pulse border-white bg-red-600"
              : "border-white/90 bg-orange-500 hover:bg-orange-400"
          }`}
        >
          {phase === "recording" ? "Stop" : "Mic"}
        </button>
        {me && <MemoryPanel me={me} onChange={refreshMe} />}
      </section>
    </div>
  );
}
