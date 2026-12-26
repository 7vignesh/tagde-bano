/**
 * Opt-in live checks against Sarvam. Spends real credits, so it is never run
 * by tests, builds or dev. Usage: bun run scripts/smoke.ts <chat|tts|stt|all|hinglish|p1>
 *
 * `eval` is the browser-driven live evaluation (see scripts/smoke-eval.ts). It needs EVAL_APPROVED=1.
 * Bounded usage: chat = 1 request, tts = 1, stt = 1, all = 3.
 * Hinglish makes up to two chat and four TTS requests with fixed test inputs.
 * P1 makes up to six chat and twelve short TTS requests. Run only with approval.
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { loadSarvamConfig } from "@/lib/config/env";
import { SarvamError } from "@/lib/sarvam/errors";
import { chat, type ChatMessage } from "@/lib/sarvam/chat";
import { chatStream } from "@/lib/sarvam/chat-stream";
import { synthesize } from "@/lib/sarvam/tts";
import { synthesizeStream } from "@/lib/sarvam/tts-stream";
import { transcribe } from "@/lib/sarvam/stt";
import { ReplyStream } from "@/lib/character/reply-stream";
import { buildConversationPrompt } from "@/lib/character/system-prompt";

const OUT_DIR = ".smoke";
const WAV_PATH = `${OUT_DIR}/tts.wav`;
const PHRASE = "चलो भाई, आज जिम चलते हैं।";
const EXPECTED = /gym|जिम/i;

type Step = "chat" | "tts" | "stt" | "hinglish" | "p1";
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

async function smokeHinglish(mode: "hinglish" | "p1" = "hinglish") {
  const config = loadSarvamConfig();
  const language = "hi-IN";
  const messages: ChatMessage[] = [];
  const prompts = [
    "भाई, आज chest मारेंगे। पहले कौन सी exercise करूँ?",
    "Actually, आज back करते हैं। शुरुआत किससे करूँ?",
  ];
  if (mode === "p1")
    prompts.push(
      "वैसे नया phone कौन सा लूँ?",
      "मैं beginner हूँ, आज हल्के workout से शुरू करना चाहता हूँ।",
      "कल शाम सात बजे gym जाने का plan है।",
      "I finished my first workout today. Can we chat in English now?",
    );
  await mkdir(OUT_DIR, { recursive: true });
  for (const [index, content] of prompts.entries()) {
    messages.push({ role: "user", content });
    const result = await run(mode, async () => {
      const started = performance.now();
      const reply = new ReplyStream();
      let firstTextMs: number | undefined;
      const clips: Promise<{ text: string; bytes: Buffer; readyMs: number }>[] = [];
      const queue = (sentences: string[]) => {
        for (const text of sentences) {
          const clip = (async () => {
            const speech = await synthesizeStream(config, { text, language });
            const bytes = Buffer.from(await new Response(speech.body).arrayBuffer());
            if (!bytes.length) throw new Error("Empty speech");
            return { text, bytes, readyMs: Math.round(performance.now() - started) };
          })();
          clip.catch(() => {});
          clips.push(clip);
        }
      };
      try {
        const system = buildConversationPrompt(language, messages);
        for await (const delta of chatStream(config, { language, messages, system })) {
          firstTextMs ??= Math.round(performance.now() - started);
          queue(reply.push(delta));
          if (reply.full) break;
        }
        queue(reply.flush());
      } finally {
        await Promise.allSettled(clips);
      }
      const audio = await Promise.all(clips);
      if (!audio.length) throw new Error("Empty reply");
      const files = await Promise.all(
        audio.map(async (clip, sentence) => {
          const file = `${OUT_DIR}/${mode}-${index + 1}-${sentence + 1}.mp3`;
          await writeFile(file, clip.bytes);
          return file;
        }),
      );
      const spoken = audio.map((clip) => clip.text).join(" ");
      return {
        value: spoken,
        info: {
          turn: index + 1,
          input: content,
          reply: spoken,
          firstTextMs,
          firstPlayableClipMs: audio[0].readyMs,
          lastClipMs: Math.max(...audio.map((clip) => clip.readyMs)),
          ttsCharacters: audio.reduce((total, clip) => total + [...clip.text].length, 0),
          files,
        },
      };
    });
    if (result === undefined) break;
    messages.push({ role: "assistant", content: result });
  }
}

const target = process.argv[2];
try {
  if (target === "chat") await smokeChat();
  else if (target === "tts") await smokeTts();
  else if (target === "stt") await smokeStt();
  else if (target === "hinglish") await smokeHinglish();
  else if (target === "p1") await smokeHinglish("p1");
  else if (target === "eval") {
    // Playwright cannot attach under Bun on Windows, so the browser driver runs in Node.
    const run = spawnSync("node", ["scripts/smoke-eval.ts"], { stdio: "inherit" });
    process.exit(run.status ?? 1);
  } else if (target === "all") {
    await smokeChat();
    const audio = await smokeTts();
    if (audio) await smokeStt(audio);
  } else {
    console.error("Usage: bun run scripts/smoke.ts <chat|tts|stt|all|hinglish|p1|eval>");
    process.exit(2);
  }
} catch (e) {
  failed = true;
  report.push({ ok: false, error: e instanceof SarvamError ? e.message : "Unexpected error" });
}

console.log(JSON.stringify(report, null, 2));
process.exit(failed ? 1 : 0);
