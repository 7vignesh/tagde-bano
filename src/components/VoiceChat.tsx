"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GymStage, STAGE_HEADER_ID, STAGE_OCCLUDER_ID } from "@/components/GymStage";
import { CommitmentCard } from "@/components/CommitmentCard";
import { MemoryPanel } from "@/components/MemoryPanel";
import type { Gesture } from "@/lib/character/gestures";
import { pickCheckInLine, pickGreeting } from "@/lib/character/greeting";
import { conversationStarters } from "@/lib/character/starters";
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
import { meterFor, monitorRecording, type LevelMeter } from "@/lib/voice/level-meter";
import { ReplyStreamError, streamReply } from "@/lib/voice/reply-stream-client";

type Phase = "idle" | "recording" | "thinking" | "speaking";

const LABEL: Record<Phase, string> = {
  idle: "Tap the mic to talk",
  recording: "Listening... tap again when you're done",
  thinking: "Thinking… tap to cancel",
  speaking: "Tap to interrupt and talk",
};

const MIC_LABEL: Record<Phase, string> = {
  idle: "Start talking",
  recording: "Stop and send",
  thinking: "Cancel reply",
  speaking: "Interrupt",
};

/** Seconds the opening wave plays before settling into idle. */
const GREETING_MS = 3200;
const MAX_RECORDING_MS = 15_000;

export function VoiceChat() {
  const [language, setLanguage] = useState<LanguageCode>("hi-IN");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string>();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const recorder = useRef<MediaRecorder>(undefined);
  const recordingMonitor = useRef<ReturnType<typeof monitorRecording>>(undefined);
  const mounted = useRef(true);
  const recordingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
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
    let preferred: LanguageCode = language;
    try {
      const stored = localStorage.getItem("tagde-language");
      if (stored && Object.hasOwn(LANGUAGES, stored)) preferred = stored as LanguageCode;
    } catch {
      // Conversation still works when browser storage is unavailable.
    }
    void getMe()
      .then((state) => {
        setMe(state);
        return state.habit;
      })
      .catch(() => null)
      .then((habit) =>
        // Day-of-year seed: the line changes daily but not on every render.
        {
          setLanguage(preferred);
          setGreeting(pickGreeting(habit, preferred, Math.floor(Date.now() / 86_400_000)));
        },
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
      recordingMonitor.current?.close();
      clearTimeout(recordingTimer.current);
      stopPlayback();
      const rec = recorder.current;
      if (rec?.state === "recording") {
        rec.onstop = null;
        rec.stream.getTracks().forEach((t) => t.stop());
        rec.stop();
      }
    };
  }, []);

  const onMicRef = useRef<() => void>(() => {});
  useEffect(() => {
    // The mic button keeps focus after a click; Space on it is still hold-to-talk,
    // and the keyup preventDefault below stops the browser's own click on release.
    const isTyping = (e: KeyboardEvent) => {
      if (!(e.target instanceof HTMLElement)) return false;
      const control = e.target.closest(
        "input, select, textarea, button, summary, [contenteditable]",
      );
      return control !== null && !control.classList.contains("gym-mic");
    };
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
    if (starting.current || recorder.current || abort.current) return;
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
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      setError("Microphone access was blocked. Allow it in the browser and try again.");
      return;
    }
    if (!mounted.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    // Space was released while the permission prompt or device start was
    // pending. Nothing was said into an open mic, so close it without creating
    // a recorder: an instant stop would only send an empty clip, and the
    // half-started recorder made the mic ignore the next tap.
    if (pressedBySpace.current && !spaceHeld.current) {
      pressedBySpace.current = false;
      stream.getTracks().forEach((track) => track.stop());
      setError("Hold Space until the mic opens, then speak.");
      return;
    }
    const chunks: Blob[] = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream);
      rec.start();
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setError("Could not start recording. Try the mic again.");
      return;
    }
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      clearTimeout(recordingTimer.current);
      recorder.current = undefined;
      stream.getTracks().forEach((t) => t.stop());
      const heardSound = recordingMonitor.current?.heardSound() ?? true;
      recordingMonitor.current?.close();
      recordingMonitor.current = undefined;
      if (!mounted.current) return;
      const audio = new Blob(chunks, { type: rec.mimeType });
      if (audio.size && heardSound) void respond(audio);
      else {
        setPhase("idle");
        setError("I didn't catch that. Try the mic again.");
      }
    };
    recorder.current = rec;
    recordingMonitor.current = monitorRecording(stream);
    recordingTimer.current = setTimeout(() => {
      if (rec.state === "recording") rec.stop();
    }, MAX_RECORDING_MS);
    setPhase("recording");
    setGreeting(undefined);
    pressedBySpace.current = false;
  }

  async function respond(input: Blob | string) {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setPhase("thinking");
    setError(undefined);
    setGreeting(undefined);
    setCelebrating(false);
    try {
      const said =
        typeof input === "string" ? input : (await transcribeAudio(input, language, signal)).trim();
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
        setGesture(gesture);
        const wav = await speak(reply, language, signal);
        if (!signal.aborted) {
          setTurns([...history, { role: "assistant", content: reply }]);
          await play(wav, signal);
        }
      }
      // Memory is written server-side after the reply, so refresh once playback ends.
      void refreshMe();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (abort.current === controller) {
        abort.current = undefined;
        setPhase("idle");
      }
    }
  }

  /**
   * Plays sentences as they arrive. The bubble grows sentence by sentence in
   * step with the voice, and the gesture starts with the first sentence.
   */
  async function streamedTurn(history: ChatTurn[], signal: AbortSignal) {
    const events = await streamReply(history, language, signal);
    const clips: { text: string; audio: Blob }[] = [];
    let said = "";
    let playing: Promise<void> | undefined;
    let wake: (() => void) | undefined;
    let ended = false;

    const player = async () => {
      for (let i = 0; ; i++) {
        while (i >= clips.length && !ended) await new Promise<void>((r) => (wake = r));
        if (i >= clips.length || signal.aborted) return;
        const { text, audio } = clips[i];
        said = said ? `${said} ${text}` : text;
        setTurns([...history, { role: "assistant", content: said }]);
        if (!(await play(audio, signal))) return;
        if (signal.aborted) return;
      }
    };

    try {
      for await (const e of events) {
        if (signal.aborted) return;
        if (e.type === "gesture") setGesture(e.gesture);
        else if (e.type === "sentence") {
          clips.push(e);
          playing ??= player();
          wake?.();
        }
      }
    } finally {
      ended = true;
      wake?.();
      // Let sentences that already arrived finish before any error is shown.
      await playing;
    }
  }

  function play(blob: Blob, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      let completed = false;
      const finish = () => {
        signal.removeEventListener("abort", finish);
        resolve(completed);
      };
      signal.addEventListener("abort", finish, { once: true });
      stopPlayback();
      const url = URL.createObjectURL(blob);
      const el = new Audio(url);
      audioUrl.current = url;
      audioEl.current = el;
      meter.current = meterFor(el);
      el.onended = () => {
        completed = true;
        finish();
      };
      el.onerror = () => {
        if (!signal.aborted) setError("Could not play the audio.");
        finish();
      };
      setPhase("speaking");
      el.play().catch(() => {
        if (!signal.aborted) setError("Audio playback was blocked by the browser.");
        finish();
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
    if (phase === "recording") {
      if (recorder.current?.state === "recording") recorder.current.stop();
      return;
    }
    if (phase === "speaking" || phase === "thinking") {
      abort.current?.abort();
      abort.current = undefined;
      stopPlayback();
      setPhase("idle");
    }
    if (phase === "idle" || phase === "speaking") {
      pressedBySpace.current = spaceHeld.current;
      void startRecording();
    }
  }

  useEffect(() => {
    onMicRef.current = onMic;
  });

  const last = turns[turns.length - 1];
  const lastReply = last?.role === "assistant" ? last.content : undefined;
  const heard = turns.findLast((t) => t.role === "user")?.content;
  const starters = conversationStarters(language, heard, me?.habit?.todayPlan);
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
    <div className="gym-app relative flex min-h-dvh w-full flex-col overflow-hidden">
      <GymStage state={{ mood, gesture, readLevel }} />

      <header
        id={STAGE_HEADER_ID}
        className="gym-header relative z-10 flex items-center justify-between gap-3"
      >
        <div>
          <h1 className="gym-wordmark">Tagde Bano</h1>
          <p className="gym-subtitle">Your voice-first gym buddy</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="sr-only sm:not-sr-only">Language</span>
            <select
              aria-label="Language"
              className="gym-select"
              value={language}
              disabled={phase !== "idle"}
              onChange={(e) => {
                const selected = e.target.value as LanguageCode;
                setLanguage(selected);
                if (!turns.length)
                  setGreeting(
                    pickGreeting(me?.habit, selected, Math.floor(Date.now() / 86_400_000)),
                  );
                try {
                  localStorage.setItem("tagde-language", selected);
                } catch {
                  // The current conversation can use the selected language.
                }
              }}
            >
              {Object.entries(LANGUAGES).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <div className="gym-stage-space flex-1" />

      <section className="gym-console relative z-10">
        <div
          id={STAGE_OCCLUDER_ID}
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-2"
        >
          <div className="gym-dialogue flex w-full flex-col items-center justify-end">
            {heard && (
              <p className="gym-transcript">
                <span>You</span> {heard}
              </p>
            )}
            {phase === "thinking" ? (
              <p className="gym-caption gym-thinking" aria-label="Tagde Bano is thinking">
                Thinking…
              </p>
            ) : (
              bubble && (
                <p
                  key={bubble}
                  data-testid="speech-bubble"
                  className="gym-caption"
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
          <button
            type="button"
            onClick={onMic}
            aria-pressed={phase === "recording"}
            aria-label={MIC_LABEL[phase]}
            className="gym-mic"
            data-phase={phase}
          >
            <MicIcon phase={phase} />
          </button>
          <p role="status" aria-live="polite" className="gym-mic-status">
            {LABEL[phase]}
            {phase === "idle" && <span className="pointer-coarse:hidden"> or hold Space</span>}
          </p>
          <div className="gym-starters" role="group" aria-label="Conversation starters">
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                lang={language}
                disabled={phase !== "idle"}
                onClick={() => {
                  if (!starting.current && !recorder.current) void respond(prompt);
                }}
              >
                {prompt}
              </button>
            ))}
          </div>
          {me?.enabled && phase === "idle" && (
            <div className="gym-extras">
              {me.habit && (
                <details name="gym-tools">
                  <summary>Plan &amp; progress</summary>
                  <CommitmentCard habit={me.habit} onHabit={onHabit} onCheckedIn={onCheckedIn} />
                </details>
              )}
              <MemoryPanel me={me} onChange={refreshMe} />
            </div>
          )}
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
