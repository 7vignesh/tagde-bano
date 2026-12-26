/**
 * Browser-driven live evaluation, started by `EVAL_APPROVED=1 bun run smoke:eval`.
 *
 * It starts the production build with credit protection on, opens Chrome with a
 * fake microphone that plays a synthetic WAV, and then executes one command at a
 * time from `.smoke/eval/inbox.json`, writing the result to `.smoke/eval/out/<id>.json`.
 * The person (or agent) reading each reply chooses the next command, so
 * follow-ups can react to what the character actually said.
 *
 * Safety: no retries, ever. Calls are counted from what the browser observes.
 * New turns are refused once the estimated spend reaches STOP_AT, the turn cap
 * is reached, or the reservation ceiling would be crossed. The spend numbers are
 * estimates, not the provider bill. EVAL_DRY=1 mocks every API (no spend) to
 * test the plumbing.
 *
 * Commands (JSON, one per inbox write, each with a unique "id"):
 *   {kind:"new", name}                       fresh browser context = fresh profile
 *   {kind:"say", text, language?, voice?, noise?, hold?: "space"|"click", note?}
 *   {kind:"silence"} | {kind:"starter", index}
 *   {kind:"interrupt", text?}                 interrupt current speech, then speak
 *   {kind:"cancel"}                           cancel while thinking
 *   {kind:"click", name} | {kind:"fill", label, value} | {kind:"language", value}
 *   {kind:"reload"} | {kind:"snapshot", name} | {kind:"forget"} | {kind:"end"}
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";

const DIR = ".smoke/eval";
const OUT = `${DIR}/out`;
const AUDIO = `${DIR}/audio`;
const SHOTS = `${DIR}/shots`;
const MIC = `${process.cwd()}/${DIR}/mic.wav`;
const PORT = 3125;
const BASE = `http://localhost:${PORT}`;
const DRY = process.env.EVAL_DRY === "1";

/** Estimated credits per observed call. Estimates only; the provider bill is not read. */
const COST = { stt: 0.05, chat: 0.12, extraction: 0.08, ttsClip: 0.06 };
const STOP_AT = 8;
const MAX_TURNS = 20;
const MAX_RESERVATION = 45;
const RESERVE = { recording: 0.25, streamed: 2, chat: 1.5, speakPerChar: 0.002 };

const ledger = {
  turns: 0,
  estimatedCredits: 0,
  reservationCredits: 0,
  calls: { stt: 0, chatStream: 0, chatFallback: 0, extraction: 0, ttsClips: 0, speakFallback: 0 },
  inputAudioGeneration: "local Windows SAPI (0 credits)",
};

const inPage = () => {
  const w = window as unknown as Record<string, unknown[]>;
  w.__ev = [];
  w.__audio = [];
  const now = () => performance.timeOrigin + performance.now();
  const ev = w.__ev;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const url = String(args[0] instanceof Request ? args[0].url : args[0]);
    const tag = /\/api\/(transcribe|reply|chat|speak)/.exec(url)?.[1];
    if (!tag) return realFetch(...args);
    ev.push({ e: `${tag}:start`, t: now() });
    const res = await realFetch(...args);
    ev.push({ e: `${tag}:headers`, t: now(), status: res.status });
    if (tag === "transcribe") {
      res
        .clone()
        .json()
        .then((j) => ev.push({ e: "stt:done", t: now(), text: j.transcript }))
        .catch(() => {});
    }
    if (tag === "reply" && res.body) {
      const [a, b] = res.body.tee();
      void (async () => {
        const reader = a.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader
            .read()
            .catch(() => ({ done: true, value: undefined }));
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            try {
              const j = JSON.parse(line);
              ev.push({
                e: `reply:${j.type}`,
                t: now(),
                index: j.index,
                text: j.text,
                gesture: j.gesture,
                kind: j.kind,
              });
              if (j.type === "sentence") w.__audio.push({ index: j.index, b64: j.audio });
            } catch {
              /* ignore */
            }
          }
        }
        ev.push({ e: "reply:end", t: now() });
      })();
      return new Response(b, { status: res.status, headers: res.headers });
    }
    return res;
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    ev.push({ e: "audio:play-called", t: now() });
    this.addEventListener("playing", () => ev.push({ e: "audio:playing", t: now() }), {
      once: true,
    });
    this.addEventListener(
      "ended",
      () => ev.push({ e: "audio:ended", t: now(), d: this.duration }),
      { once: true },
    );
    return play.call(this);
  };
  let last = "";
  setInterval(() => {
    const el = document.querySelector("[data-testid=speech-bubble]");
    const text = el?.textContent ?? "";
    if (text !== last) {
      last = text;
      ev.push({ e: "caption", t: now(), text });
    }
    const alert = document.querySelector("p[role=alert]")?.textContent;
    if (alert) ev.push({ e: "alert", t: now(), text: alert });
  }, 60);
};

type Cmd = Record<string, unknown> & { id: string; kind: string };
const num = (n: number) => Math.round(n);

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Local synthetic speech through Windows SAPI, then ffmpeg for padding and optional noise. */
function synthesize(text: string, voice: string, noise: number, silence = false) {
  const raw = `${DIR}/raw.wav`;
  if (silence) {
    spawnSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=mono",
      "-t",
      "1.5",
      "-ac",
      "1",
      MIC,
    ]);
    return 1.5;
  }
  const script = `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice($env:EVAL_VOICE); $s.SetOutputToWaveFile($env:EVAL_RAW); $s.Speak($env:EVAL_TEXT); $s.Dispose()`;
  const r = spawnSync("powershell", ["-NoProfile", "-Command", script], {
    env: {
      ...process.env,
      EVAL_VOICE: voice,
      EVAL_RAW: `${process.cwd()}/${raw}`,
      EVAL_TEXT: text,
    },
  });
  if (r.status !== 0) throw new Error("SAPI synthesis failed");
  const args = ["-y", "-loglevel", "error", "-i", raw];
  const filter =
    noise > 0
      ? `[0:a]adelay=400|400,apad=pad_dur=0.6,aresample=48000[v];anoisesrc=c=pink:a=${noise}:r=48000:d=30[n];[v][n]amix=inputs=2:duration=first:normalize=0`
      : "adelay=400|400,apad=pad_dur=0.6,aresample=48000";
  if (noise > 0) args.push("-filter_complex", filter);
  else args.push("-af", filter);
  args.push("-ac", "1", "-sample_fmt", "s16", MIC);
  const f = spawnSync("ffmpeg", args);
  if (f.status !== 0) throw new Error("ffmpeg failed");
  const probe = spawnSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    MIC,
  ]);
  return Number(String(probe.stdout).trim()) || 3;
}

export async function runEval() {
  if (process.env.EVAL_APPROVED !== "1" && !DRY) {
    console.error("Refusing to start: live Sarvam calls need explicit approval (EVAL_APPROVED=1).");
    process.exit(2);
  }
  for (const d of [DIR, OUT, AUDIO, SHOTS]) mkdirSync(d, { recursive: true });
  // Spend accumulates across driver restarts within one approved evaluation.
  if (existsSync(`${DIR}/ledger.json`) && !DRY)
    Object.assign(ledger, JSON.parse(readFileSync(`${DIR}/ledger.json`, "utf8")));
  writeFileSync(`${DIR}/ledger.json`, JSON.stringify(ledger, null, 2));
  synthesize("", "Microsoft Zira Desktop", 0, true);

  // Credit protection stays on locally: the same reservation path as production.
  const judgeCode = randomBytes(36).toString("base64url");
  const env: NodeJS.ProcessEnv = DRY
    ? {
        ...process.env,
        SARVAM_API_KEY: "",
        SUPABASE_URL: "",
        SUPABASE_SECRET_KEY: "",
        SESSION_SECRET: "",
      }
    : {
        ...process.env,
        VOICE_BUDGET_MILLI_CREDITS: "200000",
        JUDGE_BUDGET_MILLI_CREDITS: "250000",
        JUDGE_ACCESS_CODE: judgeCode,
      };
  const server: ChildProcess = spawn("bun", ["run", "start", "-p", String(PORT)], {
    shell: true,
    env,
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  // Playwright's own launcher pipe does not work under Bun on Windows, so start
  // Chrome directly and attach over the DevTools websocket.
  const chromePath = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ].find(existsSync);
  if (!chromePath) throw new Error("Chrome was not found");
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--remote-debugging-port=9333",
      `--user-data-dir=${tmpdir()}/tagde-eval-chrome`,
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${MIC}%noloop`,
      "--autoplay-policy=no-user-gesture-required",
      "--no-first-run",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let browser: Browser | undefined;
  for (let i = 0; i < 40 && !browser; i++) {
    browser = await chromium.connectOverCDP("http://127.0.0.1:9333").catch(() => undefined);
    if (!browser) await sleep(500);
  }
  if (!browser) throw new Error("Could not attach to Chrome");
  const cdp: Browser = browser;
  const contexts: { name: string; ctx: BrowserContext; page: Page }[] = [];
  let current: { name: string; ctx: BrowserContext; page: Page } | undefined;
  let seq = 0;

  async function open(name: string) {
    const ctx = await cdp.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });
    await ctx.addInitScript(inPage);
    const page = await ctx.newPage();
    if (DRY) await mockApi(page);
    else {
      const res = await page.request.post(`${BASE}/api/judge`, { data: { code: judgeCode } });
      if (!res.ok()) throw new Error(`Judge access was not accepted (HTTP ${res.status()})`);
    }
    await page.goto(BASE);
    await page.getByTestId("speech-bubble").waitFor({ timeout: 20000 });
    current = { name, ctx, page };
    contexts.push(current);
  }

  const events = (page: Page) =>
    page.evaluate(() => (window as unknown as { __ev: Record<string, unknown>[] }).__ev);
  const reset = (page: Page) =>
    page.evaluate(() => {
      const w = window as unknown as { __ev: unknown[]; __audio: unknown[] };
      w.__ev.length = 0;
      w.__audio.length = 0;
    });

  function admit(voice: boolean): string | undefined {
    const turnCost = (voice ? COST.stt : 0) + COST.chat + COST.extraction + 2 * COST.ttsClip;
    const reserve = (voice ? RESERVE.recording : 0) + RESERVE.streamed;
    if (ledger.turns >= MAX_TURNS) return "turn cap reached";
    if (ledger.estimatedCredits + turnCost > STOP_AT)
      return "estimated spend would pass the stop line";
    if (ledger.reservationCredits + reserve > MAX_RESERVATION)
      return "reservation ceiling would be crossed";
    return undefined;
  }

  /** Counts what the browser saw and returns the metrics for one turn. */
  async function finishTurn(page: Page, t0: number, label: string) {
    const ev = await events(page);
    const at = (e: string, nth = 0) => ev.filter((x) => x.e === e)[nth]?.t as number | undefined;
    const rel = (t?: number) => (t === undefined ? null : num(t - t0));
    const sentences = ev.filter((x) => x.e === "reply:sentence");
    const fallbackChat = ev.some((x) => x.e === "chat:start");
    const streamed = ev.some((x) => x.e === "reply:start");
    const sttCalled = ev.some((x) => x.e === "transcribe:start");
    const replyStatus = ev.find((x) => x.e === "reply:headers")?.status as number | undefined;
    const admitted = streamed && replyStatus === 200;
    if (sttCalled) {
      ledger.calls.stt++;
      ledger.estimatedCredits += COST.stt;
      ledger.reservationCredits += RESERVE.recording;
    }
    if (admitted) {
      ledger.calls.chatStream++;
      ledger.estimatedCredits += COST.chat;
      ledger.reservationCredits += RESERVE.streamed;
      ledger.calls.ttsClips += sentences.length;
      ledger.estimatedCredits += sentences.length * COST.ttsClip;
      if (ev.some((x) => x.e === "reply:done")) {
        ledger.calls.extraction++;
        ledger.estimatedCredits += COST.extraction;
      }
    }
    if (fallbackChat) {
      ledger.calls.chatFallback++;
      ledger.estimatedCredits += COST.chat + COST.extraction;
      ledger.calls.extraction++;
      ledger.reservationCredits += RESERVE.chat;
    }
    const plays = ev.filter((x) => x.e === "audio:playing");
    const ends = ev.filter((x) => x.e === "audio:ended");
    const gaps = plays
      .slice(1)
      .map((p, i) => (ends[i] ? num((p.t as number) - (ends[i].t as number)) : null));
    const audio =
      (await page.evaluate(
        () => (window as unknown as { __audio: { index: number; b64: string }[] }).__audio,
      )) ?? [];
    const files = audio.map((a) => {
      const f = `${AUDIO}/${label}-s${a.index}.mp3`;
      writeFileSync(f, Buffer.from(a.b64, "base64"));
      return f;
    });
    ledger.turns++;
    writeFileSync(`${DIR}/ledger.json`, JSON.stringify(ledger, null, 2));
    return {
      transcript: ev.find((x) => x.e === "stt:done")?.text ?? null,
      reply: sentences.map((s) => s.text).join(" ") || null,
      gesture: ev.find((x) => x.e === "reply:gesture")?.gesture ?? null,
      timingsMsFromRelease: {
        sttDone: rel(at("stt:done")),
        replyRequest: rel(at("reply:start")),
        replyHeaders: rel(at("reply:headers")),
        firstGestureEvent: rel(at("reply:gesture")),
        firstSentenceEvent: rel(at("reply:sentence")),
        secondSentenceEvent: rel(at("reply:sentence", 1)),
        replyDone: rel(at("reply:done")),
        firstPlayCalled: rel(at("audio:play-called")),
        firstAudiblePlaying: rel(at("audio:playing")),
        firstCaption: rel(ev.find((x) => x.e === "caption" && x.text)?.t as number | undefined),
      },
      note: "First chat token is not observable from the browser; sentence events carry text and audio together.",
      clipDurationsS: ends.map((e) => Number((e.d as number)?.toFixed?.(2))),
      gapsBetweenClipsMs: gaps,
      alerts: [...new Set(ev.filter((x) => x.e === "alert").map((x) => x.text))],
      streamError: ev.find((x) => x.e === "reply:error")?.kind ?? null,
      usedFallback: fallbackChat,
      captions: ev
        .filter((x) => x.e === "caption")
        .map((x) => ({ ms: rel(x.t as number), text: x.text })),
      audioFiles: files,
    };
  }

  async function waitIdle(page: Page, ms = 40000) {
    await page
      .getByRole("button", { name: "Start talking" })
      .waitFor({ timeout: ms })
      .catch(() => {});
  }

  async function speakTurn(c: Cmd, interrupt = false) {
    const page = current!.page;
    const reason = admit(true);
    if (reason) return { refused: reason };
    const lang = (c.language as string) ?? "";
    if (lang) await page.locator("select").first().selectOption(lang);
    const label = `${current!.name}-${String(++seq).padStart(2, "0")}`;
    const seconds =
      c.kind === "silence"
        ? synthesize("", "", 0, true)
        : synthesize(
            String(c.text),
            String(c.voice ?? "Microsoft Zira Desktop"),
            Number(c.noise ?? 0),
          );
    if (interrupt) await page.getByRole("button", { name: "Interrupt" }).click();
    else await reset(page);
    if (interrupt) await sleep(10);
    const useSpace = c.hold !== "click";
    const startBtn = page.getByRole("button", { name: "Start talking" });
    if (!interrupt) await startBtn.waitFor({ timeout: 10000 });
    if (useSpace) await page.keyboard.down("Space");
    else if (!interrupt) await startBtn.click();
    await page.getByRole("button", { name: "Stop and send" }).waitFor({ timeout: 8000 });
    await sleep(seconds * 1000 + 150);
    const t0 = Date.now();
    if (useSpace) await page.keyboard.up("Space");
    else await page.getByRole("button", { name: "Stop and send" }).click();
    await page
      .getByRole("button", { name: /Start talking|Interrupt/ })
      .first()
      .waitFor({ timeout: 30000 })
      .catch(() => {});
    await waitIdle(page);
    await sleep(400);
    const turn = await finishTurn(page, t0, label);
    return {
      label,
      inputSource: `synthetic SAPI (${c.voice ?? "Zira"}), ${c.noise ? "with pink noise" : "clean"}`,
      inputText: c.text ?? null,
      clipSeconds: Number(seconds.toFixed(2)),
      ...turn,
    };
  }

  const commands = new Set<string>();
  console.log("eval driver ready; waiting for commands in", `${DIR}/inbox.json`);
  try {
    for (;;) {
      await sleep(300);
      if (!existsSync(`${DIR}/inbox.json`)) continue;
      let cmd: Cmd;
      try {
        cmd = JSON.parse(readFileSync(`${DIR}/inbox.json`, "utf8").replace(/^\uFEFF/, ""));
      } catch {
        continue;
      }
      if (!cmd.id || commands.has(cmd.id)) continue;
      commands.add(cmd.id);
      let result: unknown;
      try {
        const page = current?.page;
        if (cmd.kind === "end") break;
        else if (cmd.kind === "new") {
          await open(String(cmd.name));
          result = { ok: true };
        } else if (cmd.kind === "say" || cmd.kind === "silence") result = await speakTurn(cmd);
        else if (cmd.kind === "interrupt") result = await speakTurn(cmd, true);
        else if (cmd.kind === "barge") {
          // Speak A, interrupt during A's first sentence by speaking B straight away.
          const reason = ledger.turns + 2 > MAX_TURNS ? "turn cap reached" : admit(true);
          if (reason) result = { refused: reason };
          else {
            await reset(page!);
            const secondsA = synthesize(String(cmd.text), "Microsoft David Desktop", 0);
            await page!.keyboard.down("Space");
            await page!.getByRole("button", { name: "Stop and send" }).waitFor({ timeout: 8000 });
            await sleep(secondsA * 1000 + 150);
            const t0 = Date.now();
            await page!.keyboard.up("Space");
            // The fake mic reads its file when the device opens, so B can be written now.
            const secondsB = synthesize(String(cmd.next), "Microsoft David Desktop", 0);
            await page!
              .waitForFunction(
                () =>
                  (window as unknown as { __ev: { e: string }[] }).__ev.some(
                    (x) => x.e === "audio:playing",
                  ),
                undefined,
                { timeout: 20000 },
              )
              .catch(() => {});
            await sleep(Number(cmd.afterMs ?? 700));
            const tInterrupt = Date.now();
            const synthMs = 0;
            // Space while speaking interrupts and opens the mic in one press.
            await page!.keyboard.down("Space");
            await page!.getByRole("button", { name: "Stop and send" }).waitFor({ timeout: 8000 });
            await sleep(secondsB * 1000 + 150);
            await page!.keyboard.up("Space");
            await sleep(1500);
            await waitIdle(page!);
            await sleep(3000);
            const ev = (await events(page!)) as { e: string; t: number; text?: string }[];
            const interruptAt = tInterrupt + synthMs;
            const after = ev.filter((x) => x.t > interruptAt);
            const first = ev.filter((x) => x.t <= interruptAt && x.e === "reply:sentence");
            const replies = ev.filter((x) => x.e === "reply:start").length;
            const turn = await finishTurn(page!, t0, `${current!.name}-barge`);
            ledger.turns++; // Two spoken turns.
            if (replies > 1) {
              ledger.calls.stt++;
              ledger.calls.chatStream++;
              ledger.calls.extraction++;
              ledger.estimatedCredits += COST.stt + COST.chat + COST.extraction;
              ledger.reservationCredits += RESERVE.recording + RESERVE.streamed;
            }
            writeFileSync(`${DIR}/ledger.json`, JSON.stringify(ledger, null, 2));
            result = {
              firstReplySentencesBeforeInterrupt: first.map((x) => x.text),
              playCallsAfterInterrupt: after.filter((x) => x.e === "audio:play-called").length,
              captionsAfterInterrupt: after.filter((x) => x.e === "caption").map((x) => x.text),
              replyRequests: replies,
              interruptMsAfterRelease: interruptAt - t0,
              ...turn,
            };
          }
        } else if (cmd.kind === "starter") {
          const reason = admit(false);
          if (reason) result = { refused: reason };
          else {
            await reset(page!);
            const t0 = Date.now();
            await page!
              .locator("[aria-label='Conversation starters'] button")
              .nth(Number(cmd.index))
              .click();
            await sleep(500);
            await waitIdle(page!);
            await sleep(400);
            result = {
              inputSource: "starter button tap (real UI)",
              ...(await finishTurn(
                page!,
                t0,
                `${current!.name}-${String(++seq).padStart(2, "0")}`,
              )),
            };
          }
        } else if (cmd.kind === "cancel") {
          const reason = admit(true);
          if (reason) result = { refused: reason };
          else {
            synthesize(
              String(cmd.text ?? "bhai chest ka kya scene hai"),
              "Microsoft Zira Desktop",
              0,
            );
            await reset(page!);
            await page!.keyboard.down("Space");
            await page!.getByRole("button", { name: "Stop and send" }).waitFor();
            await sleep(2500);
            const t0 = Date.now();
            await page!.keyboard.up("Space");
            await page!.getByRole("button", { name: "Cancel reply" }).click({ timeout: 5000 });
            await sleep(6000);
            result = {
              cancelled: true,
              ...(await finishTurn(page!, t0, `${current!.name}-cancel`)),
            };
          }
        } else if (cmd.kind === "click") {
          await page!
            .getByRole("button", { name: String(cmd.name) })
            .first()
            .click({ timeout: 5000 })
            .catch(async () => page!.getByText(String(cmd.name)).first().click({ timeout: 5000 }));
          await sleep(500);
          result = { ok: true };
        } else if (cmd.kind === "fill") {
          await page!.getByLabel(String(cmd.label)).first().fill(String(cmd.value));
          result = { ok: true };
        } else if (cmd.kind === "language") {
          await page!.locator("select").first().selectOption(String(cmd.value));
          result = { ok: true };
        } else if (cmd.kind === "reload") {
          await page!.reload();
          await page!.getByTestId("speech-bubble").waitFor({ timeout: 20000 });
          result = { ok: true };
        } else if (cmd.kind === "snapshot") {
          const file = `${SHOTS}/${String(cmd.name)}.png`;
          await page!.screenshot({ path: file });
          result = { file, text: (await page!.locator("body").innerText()).slice(0, 3000) };
        } else if (cmd.kind === "forget") {
          const r = await page!.request.delete(`${BASE}/api/me`);
          result = { status: r.status() };
        } else result = { error: "unknown command" };
      } catch (e) {
        result = { error: String(e instanceof Error ? e.message : e).slice(0, 400) };
      }
      writeFileSync(
        `${OUT}/${cmd.id}.json`,
        JSON.stringify({ id: cmd.id, ledger, result }, null, 2),
      );
    }
  } finally {
    // Delete every test profile created in this run. Existing profiles are never touched.
    for (const { page } of contexts) await page.request.delete(`${BASE}/api/me`).catch(() => {});
    await cdp.close().catch(() => {});
    chrome.kill();
    spawnSync("taskkill", ["/pid", String(chrome.pid), "/t", "/f"]);
    server.kill();
    spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"]);
    rmSync(MIC, { force: true });
    writeFileSync(`${DIR}/ledger.json`, JSON.stringify(ledger, null, 2));
  }
}

/** Dry-run mocks: the same URLs, no network, no spend. */
async function mockApi(page: Page) {
  await page.route("**/api/me*", (r) =>
    r.fulfill({ json: { enabled: false, healthConsent: false, memories: [], habit: null } }),
  );
  await page.route("**/api/transcribe", async (r) => {
    const size = r.request().postDataBuffer()?.length ?? 0;
    await r.fulfill({ json: { transcript: `dry-run audio ${size} bytes`, languageCode: "hi-IN" } });
  });
  await page.route("**/api/reply", (r) =>
    r.fulfill({
      contentType: "application/x-ndjson",
      body: `${JSON.stringify({ type: "gesture", gesture: "talk" })}\n${JSON.stringify({ type: "done", reply: "x" })}\n`,
    }),
  );
}

if (process.argv[1]?.endsWith("smoke-eval.ts")) await runEval();
