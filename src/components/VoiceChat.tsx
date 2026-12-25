"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GymStage, STAGE_HEADER_ID, STAGE_OCCLUDER_ID } from "@/components/GymStage";
import { CommitmentCard } from "@/components/CommitmentCard";
import { MemoryPanel } from "@/components/MemoryPanel";
import type { Gesture } from "@/lib/character/gestures";
import { pickCheckInLine, pickGreeting } from "@/lib/character/greeting";
import { LANGUAGES, type LanguageCode } from "@/lib/sarvam/languages";
import {
  askCharacter,
  getMe,
  recentTurns,
  speak,
  transcribeAudio,
  type ChatTurn,
  type Habit,
  type MeState,
} from "@/lib/voice/client";
import { meterFor, type LevelMeter } from "@/lib/voice/level-meter";
import { ReplyStreamError, streamReply } from "@/lib/voice/reply-stream-client";

type Phase = "idle" | "recording" | "thinking" | "speaking";

const LABEL: Record<Phase, string> = {
  idle: "Tap the mic to talk",
  recording: "Listening... tap again when you're done",
  thinking: "Thinking...",
  speaking: "Tap to interrupt",
};

const MIC_LABEL: Record<Phase, string> = {
  idle: "Start talking",
  recording: "Stop and send",
  thinking: "Thinking",
  speaking: "Interrupt",
};

/** Seconds the opening wave plays before settling into idle. */
const GREETING_MS = 3200;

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
  const [greeting, setGreeting] = useState<string>();
  const [waving, setWaving] = useState(true);
  /** A short local celebration after a button check-in: cheer gesture plus a line. */
  const [celebrating, setCelebrating] = useState(false);
  const spaceHeld = useRef(false);
  /** True while the mic permission prompt or device start is pending. */
  const starting = useRef(false);

  useEffect(() => {
    const id = setTimeout(() => setWaving(false), GREETING_MS);
    return () => clearTimeout(id);
  }, []);

  const refreshMe = useCallback(
    () =>
      getMe()
        .then(setMe)
        .catch(() => setMe(undefined)),
    [],
  );

  useEffect(() => {
    void getMe()
      .then((state) => {
        setMe(state);
        return state.habit;
      })
      .catch(() => null)
      .then((habit) =>
        // Day-of-year seed: the line changes daily but not on every render.
        setGreeting(pickGreeting(habit, language, Math.floor(Date.now() / 86_400_000))),
      );
    // Greeting is picked once per visit, for the language at load time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const onMicRef = useRef<() => void>(() => {});
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement &&
      e.target.closest("input, select, textarea, button, summary, [contenteditable]") !== null;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || isTyping(e)) return;
      e.preventDefault();
      spaceHeld.current = true;
      onMicRef.current();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !spaceHeld.current) return;
      e.preventDefault();
      spaceHeld.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  async function startRecording() {
    // A second tap while the mic is opening would start a second recorder and
    // leave the first one's microphone running.
    if (starting.current) return;
    starting.current = true;
    try {
      await openRecorder();
    } finally {
      starting.current = false;
    }
  }

  async function openRecorder() {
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
    setGreeting(undefined);
    // Space released before the mic opened: send straight away.
    if (spaceHeld.current === false && pressedBySpace.current) rec.stop();
    pressedBySpace.current = false;
  }

  async function respond(audio: Blob | string) {
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setPhase("thinking");
    try {
      setError(undefined);
      const said =
        typeof audio === "string" ? audio : (await transcribeAudio(audio, language, signal)).trim();
      if (!said) {
        setError("I did not catch that. Try again.");
        return;
      }
      const history = recentTurns([...turns, { role: "user", content: said }]);
      setTurns(history);
      try {
        await streamedTurn(history, signal);
      } catch (e) {
        // Nothing has been spoken yet, so the original one-shot path can take
        // over without repeating anything. Failures mid-speech are shown instead.
        if (signal.aborted || !(e instanceof ReplyStreamError) || !e.beforeSpeech) throw e;
        const { reply, gesture } = await askCharacter(history, language, signal);
        setTurns([...history, { role: "assistant", content: reply }]);
        setGesture(gesture);
        const wav = await speak(reply, language, signal);
        await play(wav, signal);
      }
      // Memory is written server-side after the reply, so refresh once playback ends.
      void refreshMe();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (!signal.aborted) setPhase("idle");
    }
  }

  /**
   * Plays sentences as they arrive. The bubble grows sentence by sentence in
   * step with the voice, and the gesture starts with the first sentence.
   */
  async function streamedTurn(history: ChatTurn[], signal: AbortSignal) {
    const events = await streamReply(history, language, signal);
    const clips: Blob[] = [];
    let said = "";
    let playing: Promise<void> | undefined;
    let wake: (() => void) | undefined;
    let ended = false;

    const player = async () => {
      for (let i = 0; ; i++) {
        while (i >= clips.length && !ended) await new Promise<void>((r) => (wake = r));
        if (i >= clips.length || signal.aborted) return;
        await play(clips[i], signal);
        if (signal.aborted) return;
      }
    };

    try {
      for await (const e of events) {
        if (signal.aborted) return;
        if (e.type === "gesture") setGesture(e.gesture);
        else if (e.type === "sentence") {
          said = said ? `${said} ${e.text}` : e.text;
          setTurns([...history, { role: "assistant", content: said }]);
          clips.push(e.audio);
          playing ??= player();
          wake?.();
        } else {
          setTurns([...history, { role: "assistant", content: e.reply }]);
        }
      }
    } finally {
      ended = true;
      wake?.();
      // Let sentences that already arrived finish before any error is shown.
      await playing;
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

  const onHabit = useCallback((habit: Habit) => {
    setMe((m) => (m ? { ...m, habit } : m));
  }, []);

  const onCheckedIn = useCallback(() => {
    setGesture("cheer");
    setGreeting(pickCheckInLine(language, Date.now()));
    setCelebrating(true);
    setTimeout(() => setCelebrating(false), 3000);
  }, [language]);

  const pressedBySpace = useRef(false);
  function onMic() {
    if (phase === "idle") {
      pressedBySpace.current = spaceHeld.current;
      void startRecording();
    } else if (phase === "recording") recorder.current?.stop();
    else if (phase === "speaking") {
      abort.current?.abort();
      stopPlayback();
      setPhase("idle");
    }
  }

  useEffect(() => {
    onMicRef.current = onMic;
  });

  const last = turns[turns.length - 1];
  const lastReply = last?.role === "assistant" ? last.content : undefined;
  const heard = turns.findLast((t) => t.role === "user")?.content;
  const plan = me?.habit?.todayPlan;
  const focus = plan?.kind === "workout" ? plan.focus : null;
  const hindi = language === "hi-IN";
  const prompts =
    plan?.kind === "rest" && !heard
      ? ["How do I recover?", "Plan tomorrow?", "Gym joke?"]
      : !heard && !focus
        ? hindi
          ? ["Chest day hai", "Form tips?", "Gym joke suna"]
          : ["It's chest day", "Form tips?", "Gym joke?"]
        : /chest|चेस्ट/i.test(heard ?? focus ?? "")
          ? hindi
            ? ["Back karun?", "Dumbbell tips?", "Warm-up?"]
            : ["Back instead?", "Dumbbell tips?", "Warm-up?"]
          : hindi
            ? ["Aaj ka plan?", "Aur bata", "Kya yaad hai?"]
            : ["Today's plan?", "Tell me more", "What do you remember?"];
  // A check-in line replaces the last reply until the next turn.
  const bubble =
    phase === "thinking" ? undefined : celebrating ? greeting : (lastReply ?? greeting);
  const mood =
    phase === "recording"
      ? "listening"
      : phase === "idle" && celebrating
        ? "speaking"
        : phase === "idle" && waving
          ? "greeting"
          : phase;
  return (
    <div className="relative flex min-h-dvh w-full flex-col overflow-hidden text-white">
      <GymStage state={{ mood, gesture, readLevel }} />

      <header
        id={STAGE_HEADER_ID}
        className="relative z-10 flex items-center justify-between gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 sm:p-4"
      >
        <div>
          <h1 className="text-xl font-black tracking-tight drop-shadow sm:text-3xl">Tagde Bano</h1>
          <p className="hidden text-sm text-white/80 sm:block">
            Your gym buddy. Ask about lifts, form or today’s plan.
          </p>
        </div>
        <div className="flex items-center gap-2">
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
        </div>
      </header>

      <div className="flex-1" />

      <section className="relative z-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pt-10 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 sm:pt-16 sm:pb-5">
        <div
          id={STAGE_OCCLUDER_ID}
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-2.5 sm:gap-3"
        >
          <div className="flex w-full flex-col items-center justify-end gap-2">
            {heard && (
              <p className="max-w-md rounded-2xl rounded-br-sm bg-orange-500/90 px-3 py-1.5 text-sm text-white shadow self-end">
                <span className="sr-only">You said: </span>
                {heard}
              </p>
            )}
            {phase === "thinking" ? (
              <p
                className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm bg-white/95 px-5 py-4 shadow-lg"
                aria-label="Tagde Bano is thinking"
              >
                <span className="h-2 w-2 animate-bounce rounded-full bg-neutral-700 [animation-delay:-0.3s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-neutral-700 [animation-delay:-0.15s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-neutral-700" />
              </p>
            ) : (
              bubble && (
                <p
                  key={bubble}
                  data-testid="speech-bubble"
                  className="max-w-md animate-[pop_180ms_ease-out] rounded-2xl border border-white/15 bg-zinc-950/80 px-3.5 py-2 text-center text-base leading-snug font-medium text-white shadow-lg backdrop-blur-md sm:px-4 sm:py-3 sm:text-lg"
                  aria-live="polite"
                >
                  {bubble}
                </p>
              )
            )}
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-red-600/90 px-3 py-1.5 text-sm text-white">
              {error}
            </p>
          )}
          {phase === "idle" && (
            <div role="group" aria-label="Ask your gym buddy" className="flex flex-wrap justify-center gap-1.5">
              {prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    if (!starting.current) void respond(prompt);
                  }}
                  className="min-h-10 rounded-full border border-white/20 bg-zinc-900/90 px-3 text-xs font-medium text-white transition-colors hover:border-orange-400 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-orange-300 sm:text-sm"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={onMic}
            disabled={phase === "thinking"}
            aria-pressed={phase === "recording"}
            aria-label={MIC_LABEL[phase]}
            className={`relative grid h-16 w-16 place-items-center rounded-full border-4 shadow-xl transition-[transform,background-color] duration-150 focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white active:scale-95 disabled:cursor-wait disabled:opacity-60 sm:h-20 sm:w-20 ${
              phase === "recording"
                ? "border-white bg-red-600"
                : phase === "speaking"
                  ? "border-white/90 bg-neutral-800 hover:bg-neutral-700"
                  : "border-white/90 bg-orange-500 hover:scale-105 hover:bg-orange-400"
            }`}
          >
            {phase === "recording" && (
              <span className="absolute inset-0 animate-ping rounded-full bg-red-500/60 motion-reduce:hidden" />
            )}
            <MicIcon phase={phase} />
          </button>
          <p role="status" aria-live="polite" className="text-sm text-white/85">
            {LABEL[phase]}
            {phase === "idle" && <span className="pointer-coarse:hidden"> or hold Space</span>}
          </p>
          {me?.enabled && me.habit && phase === "idle" && (
            <details className="w-full text-center">
              <summary className="mx-auto w-fit cursor-pointer rounded-full bg-white/10 px-4 py-2 text-sm font-medium text-orange-200 hover:bg-white/15">
                {plan?.kind === "rest"
                  ? "Today · Rest day"
                  : plan
                    ? ["Today", focus || "Workout", plan.time].filter(Boolean).join(" · ")
                    : "My plan & check-in"}
              </summary>
              <div className="mt-2 flex justify-center">
                <CommitmentCard habit={me.habit} onHabit={onHabit} onCheckedIn={onCheckedIn} />
              </div>
            </details>
          )}
          {me && <MemoryPanel me={me} onChange={refreshMe} />}
        </div>
      </section>
    </div>
  );
}

function MicIcon({ phase }: { phase: Phase }) {
  const common = {
    width: 34,
    height: 34,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2.2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "relative text-white",
  };
  if (phase === "recording")
    return (
      <svg {...common}>
        <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
      </svg>
    );
  if (phase === "speaking")
    return (
      <svg {...common}>
        <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
        <path d="m16 9 5 6M21 9l-5 6" />
      </svg>
    );
  return (
    <svg {...common}>
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
