import { test as base, expect, type Page } from "@playwright/test";
import { buildHabit, type Habit } from "../src/lib/habit/summary";
import type { Plan } from "../src/lib/habit/plans";

/** A valid, silent 16 kHz mono WAV, 0.6 s long, so playback really runs. */
function silentWav(seconds = 0.6, rate = 16000): Buffer {
  const data = Math.round(seconds * rate) * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b;
}

export interface MockState {
  me: {
    enabled: boolean;
    healthConsent: boolean;
    memories: { id: number; content: string; category: string }[];
    habit: Habit | null;
  };
  /** Source data for the habit. Set these, then the habit is rebuilt on each /api/me. */
  visits: string[];
  plans: Plan[];
  /** Simulated "now" for habit maths (the browser uses its own clock for nothing else). */
  now: Date;
  transcript: string;
  reply: string;
  gesture: string;
  /** Override a route's status to test failures. */
  fail: Partial<Record<"transcribe" | "chat" | "speak", number>>;
  /** Delay before /api/speak answers, ms. */
  speakDelay: number;
  /** Delay before /api/transcribe answers, ms, so the thinking state is observable. */
  transcribeDelay: number;
  /**
   * How /api/reply (the streamed path) behaves: "ok" streams normally,
   * "http" fails with 503 before streaming, "before-speech" sends an error
   * event before any sentence, "mid-speech" fails after the first sentence.
   */
  stream: "ok" | "http" | "before-speech" | "mid-speech" | "budget";
  audioSeconds: number;
  requests: { path: string; body: unknown }[];
}

export const test = base.extend<{ api: MockState }>({
  api: async ({ page }, provide) => {
    const state: MockState = {
      me: { enabled: true, healthConsent: false, memories: [], habit: null },
      visits: [],
      plans: [],
      // 10:00 on Friday 2026-12-25 in India.
      now: new Date("2026-12-25T04:30:00Z"),
      transcript: "bhai aaj legs skip karte hain",
      reply: "Haan bhai, chest toh kal bhi maari thi. Neeche ka construction kab shuru karega?",
      gesture: "facepalm",
      fail: {},
      speakDelay: 0,
      transcribeDelay: 0,
      stream: "ok",
      audioSeconds: 0.6,
      requests: [],
    };
    const err = (status: number, message: string) => ({
      status,
      json: { error: { kind: "x", message } },
    });
    await page.route("**/api/me*", async (route) => {
      const req = route.request();
      if (req.method() === "PATCH") {
        const body = req.postDataJSON();
        if ("memoryId" in body) {
          const note = state.me.memories.find((item) => item.id === body.memoryId);
          if (!note)
            return route.fulfill({ status: 400, json: { error: { message: "Note unavailable" } } });
          note.content = body.content;
          return route.fulfill({ json: { updated: true } });
        }
        state.me.healthConsent = body.healthConsent;
        if (!state.me.healthConsent)
          state.me.memories = state.me.memories.filter((item) => item.category !== "health");
        return route.fulfill({ json: { healthConsent: state.me.healthConsent } });
      }
      if (req.method() === "DELETE") {
        state.me = { ...state.me, memories: [], habit: null, healthConsent: false };
        state.visits = [];
        state.plans = [];
        return route.fulfill({ json: { forgotten: true } });
      }
      return route.fulfill({ json: { ...state.me, habit: habitOf(state) } });
    });
    await page.route("**/api/plan", async (route) => {
      const { change } = route.request().postDataJSON() as {
        change: {
          action: string;
          date: string;
          kind?: "workout" | "rest";
          focus?: string;
          time?: string;
        };
      };
      state.requests.push({ path: "plan", body: change });
      if (change.action === "plan") {
        state.plans = state.plans.filter((p) => p.date !== change.date);
        state.plans.push({
          date: change.date,
          kind: change.kind!,
          focus: change.kind === "workout" ? (change.focus ?? null) : null,
          time: change.kind === "workout" ? (change.time ?? null) : null,
        });
      } else if (change.action === "clear-plan") {
        state.plans = state.plans.filter((p) => p.date !== change.date);
      } else if (change.action === "check-in") {
        if (!state.visits.includes(change.date)) state.visits.push(change.date);
      } else if (change.action === "undo-check-in") {
        state.visits = state.visits.filter((d) => d !== change.date);
      }
      return route.fulfill({ json: { habit: habitOf(state) } });
    });
    await page.route("**/api/transcribe", async (route) => {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      state.requests.push({
        path: "transcribe",
        body: { language: body.match(/name="language"\r\n\r\n([^\r]+)/)?.[1] },
      });
      if (state.transcribeDelay) await new Promise((r) => setTimeout(r, state.transcribeDelay));
      if (state.fail.transcribe) return route.fulfill(err(state.fail.transcribe, "STT failed"));
      return route.fulfill({ json: { transcript: state.transcript, languageCode: "hi-IN" } });
    });
    await page.route("**/api/chat", async (route) => {
      state.requests.push({ path: "chat", body: route.request().postDataJSON() });
      if (state.fail.chat)
        return route.fulfill(err(state.fail.chat, "Too many requests. Try again in a moment."));
      return route.fulfill({ json: { reply: state.reply, gesture: state.gesture } });
    });
    await page.route("**/api/reply", async (route) => {
      const body = route.request().postDataJSON();
      state.requests.push({ path: "reply", body });
      if (state.stream === "http") return route.fulfill(err(503, "Busy"));
      if (state.stream === "budget") return route.fulfill(err(429, "Live voice is unavailable"));
      if (state.fail.chat)
        return route.fulfill(err(state.fail.chat, "Too many requests. Try again in a moment."));
      const line = (o: object) => `${JSON.stringify(o)}\n`;
      if (state.stream === "before-speech") {
        return route.fulfill({
          contentType: "application/x-ndjson",
          body: line({ type: "error", kind: "server", message: "Busy", spoken: false }),
        });
      }
      // Same sentence split as the server: at most two.
      const sentences = state.reply.match(/[^.!?]+[.!?]+/g)?.map((x) => x.trim()) ?? [state.reply];
      const audio = silentWav(state.audioSeconds).toString("base64");
      let out = line({ type: "gesture", gesture: state.gesture });
      out += line({ type: "sentence", index: 0, text: sentences[0], audio });
      if (state.stream === "mid-speech") {
        out += line({
          type: "error",
          kind: "server",
          message: "Speech cut out. Try again.",
          spoken: true,
        });
      } else {
        sentences.slice(1, 2).forEach((text, i) => {
          out += line({ type: "sentence", index: i + 1, text, audio });
        });
        out += line({ type: "done", reply: sentences.slice(0, 2).join(" ") });
      }
      return route.fulfill({ contentType: "application/x-ndjson", body: out });
    });
    await page.route("**/api/speak", async (route) => {
      state.requests.push({ path: "speak", body: route.request().postDataJSON() });
      if (state.speakDelay) await new Promise((r) => setTimeout(r, state.speakDelay));
      if (state.fail.speak) return route.fulfill(err(state.fail.speak, "TTS failed"));
      return route.fulfill({ body: silentWav(state.audioSeconds), contentType: "audio/wav" });
    });
    await provide(state);
  },
});

export { expect };

/** Same habit maths as the server, from the mock's visits and plans. */
function habitOf(state: MockState): Habit | null {
  if (!state.me.enabled) return null;
  return buildHabit(state.visits, state.plans, state.now, "Asia/Kolkata");
}

/**
 * The greeting bubble is set in an effect, so once it shows the page is
 * hydrated and its listeners are attached. (The status line is server
 * rendered, so it cannot be used for this.)
 */
export async function ready(page: Page) {
  await expect(page.getByTestId("speech-bubble")).toBeVisible();
}

/** The app's own error message (Next.js also renders an empty role=alert route announcer). */
export const appAlert = (page: Page) => page.locator("p[role=alert]");

export async function talk(page: Page, holdMs = 600) {
  await ready(page);
  await page.getByRole("button", { name: "Start talking" }).click();
  await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
  await page.waitForTimeout(holdMs);
  await page.getByRole("button", { name: "Stop and send" }).click();
}
