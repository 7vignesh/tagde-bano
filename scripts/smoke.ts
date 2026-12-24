/**
 * Opt-in live checks against Sarvam. Spends real credits, so it is never run
 * by tests, builds or dev. Usage: bun run scripts/smoke.ts <chat|tts|stt|all>
 *
 * Bounded usage: chat = 1 request, tts = 1, stt = 1, all = 3.
 * Output holds only models, status, latency, usage and duration. No keys, no
 * transcript text beyond the fixed test phrase.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { loadSarvamConfig } from "@/lib/config/env";
import { SarvamError } from "@/lib/sarvam/errors";
import { chat } from "@/lib/sarvam/chat";
import { synthesize } from "@/lib/sarvam/tts";
import { transcribe } from "@/lib/sarvam/stt";

const OUT_DIR = ".smoke";
const WAV_PATH = `${OUT_DIR}/tts.wav`;
const PHRASE = "चलो भाई, आज जिम चलते हैं।";
const EXPECTED = /gym|जिम/i;

type Step = "chat" | "tts" | "stt";
const report: Record<string, unknown>[] = [];
let failed = false;

async function run<T>(step: Step, fn: () => Promise<{ value: T; info: Record<string, unknown> }>) {
  try {
    const { value, info } = await fn();
    report.push({ step, ok: true, ...info });
    return value;
  } catch (e) {
    failed = true;
    const info =
      e instanceof SarvamError
        ? { kind: e.kind, status: e.status, code: e.code, requestId: e.requestId, error: e.message }
        : { error: "Unexpected non-Sarvam error" };
    report.push({ step, ok: false, ...info });
    return undefined;
  }
}

async function smokeChat() {
  const config = loadSarvamConfig();
  return run("chat", async () => {
    const r = await chat(config, {
      language: "hi-IN",
      messages: [{ role: "user", content: "Bhai, aaj gym jaane ka mann nahi hai." }],
    });
    return {
      value: r.reply,
      info: {
        model: r.model,
        status: r.meta.status,
        latencyMs: r.meta.latencyMs,
        usage: r.usage,
        finishReason: r.finishReason,
        replyChars: r.reply.length,
      },
    };
  });
}

async function smokeTts() {
  const config = loadSarvamConfig();
  return run("tts", async () => {
    const r = await synthesize(config, { text: PHRASE, language: "hi-IN" });
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(WAV_PATH, r.audio);
    return {
      value: r.audio,
      info: {
        model: r.model,
        status: r.meta.status,
        latencyMs: r.meta.latencyMs,
        audioBytes: r.audio.length,
        audioSeconds: r.durationSeconds,
        savedTo: WAV_PATH,
      },
    };
  });
}

async function smokeStt(audio?: Uint8Array) {
  const config = loadSarvamConfig();
  return run("stt", async () => {
    const bytes =
      audio ??
      new Uint8Array(
        await readFile(WAV_PATH).catch(() => {
          throw new Error(`No ${WAV_PATH}. Run smoke:tts first.`);
        }),
      );
    const r = await transcribe(config, {
      audio: new Blob([bytes as BlobPart], { type: "audio/wav" }),
      filename: "tts.wav",
      language: "hi-IN",
      mode: "codemix",
    });
    const semanticOk = EXPECTED.test(r.transcript);
    if (!semanticOk) failed = true;
    return {
      value: r.transcript,
      info: {
        model: r.model,
        status: r.meta.status,
        latencyMs: r.meta.latencyMs,
        detectedLanguage: r.languageCode,
        transcriptChars: r.transcript.length,
        semanticCheck: semanticOk ? "pass: mentions gym/जिम" : "FAIL: expected gym/जिम",
      },
    };
  });
}

const target = process.argv[2];
try {
  if (target === "chat") await smokeChat();
  else if (target === "tts") await smokeTts();
  else if (target === "stt") await smokeStt();
  else if (target === "all") {
    await smokeChat();
    const audio = await smokeTts();
    if (audio) await smokeStt(audio);
  } else {
    console.error("Usage: bun run scripts/smoke.ts <chat|tts|stt|all>");
    process.exit(2);
  }
} catch (e) {
  failed = true;
  report.push({ ok: false, error: e instanceof SarvamError ? e.message : "Unexpected error" });
}

console.log(JSON.stringify(report, null, 2));
process.exit(failed ? 1 : 0);
