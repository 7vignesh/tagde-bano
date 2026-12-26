import { appAlert, expect, ready, talk, test } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * Hostile-environment checks: slow permission prompts, recorder failure,
 * navigation, blocked playback, reloads and immediate re-speaking. All APIs
 * are mocked, so nothing here can reach Sarvam.
 */

type W = {
  __streams: MediaStream[];
  __requests: number;
  __recorders: number;
  __grant: () => void;
  __plays: number;
  __playLog: string[];
};

/** Records every microphone stream, optionally delaying the permission result. */
async function trackMic(page: Page, delayMs = 0) {
  await page.addInitScript((delay) => {
    const w = window as unknown as W;
    w.__streams = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const stream = await real(c);
      w.__streams.push(stream);
      return stream;
    };
  }, delayMs);
}

/**
 * Microphone whose permission resolves only when the test calls __grant(),
 * so the order of key presses, taps and permission is explicit. Also counts
 * permission requests, streams and recorders.
 */
async function controlledMic(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as W;
    w.__streams = [];
    w.__requests = 0;
    w.__recorders = 0;
    const pending: (() => void)[] = [];
    w.__grant = () => pending.shift()?.();
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      w.__requests++;
      await new Promise<void>((resolve) => pending.push(resolve));
      const stream = await real(c);
      w.__streams.push(stream);
      return stream;
    };
    const Base = window.MediaRecorder;
    window.MediaRecorder = class extends Base {
      constructor(...args: ConstructorParameters<typeof MediaRecorder>) {
        super(...args);
        w.__recorders++;
      }
    };
  });
}

const micState = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as W;
    return {
      requests: w.__requests,
      streams: w.__streams.length,
      live: w.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === "live").length,
      recorders: w.__recorders,
    };
  });

const liveTracks = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as W).__streams
        .flatMap((s) => s.getTracks())
        .filter((t) => t.readyState === "live").length,
  );

test.describe("edge cases", () => {
  test("Space released before the microphone permission completes does not stick", async ({
    page,
    api,
  }) => {
    await controlledMic(page);
    await page.goto("/");
    await ready(page);
    await page.keyboard.down("Space");
    await expect.poll(() => micState(page)).toMatchObject({ requests: 1, streams: 0 });
    await page.keyboard.up("Space");
    // Permission resolves only after the key is already up.
    await page.evaluate(() => (window as unknown as W).__grant());
    await expect(appAlert(page)).toContainText("Hold Space until the mic opens");
    expect(await micState(page)).toEqual({ requests: 1, streams: 1, live: 0, recorders: 0 });
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    expect(api.requests.filter((r) => r.path === "transcribe")).toEqual([]);

    // The next recording works and closes its microphone too.
    await page.getByRole("button", { name: "Start talking" }).click();
    await expect.poll(() => micState(page)).toMatchObject({ requests: 2 });
    await page.evaluate(() => (window as unknown as W).__grant());
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.getByRole("button", { name: "Stop and send" }).click();
    await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
    expect(await micState(page)).toEqual({ requests: 2, streams: 2, live: 0, recorders: 1 });
    expect(api.requests.filter((r) => r.path === "transcribe")).toHaveLength(1);
  });

  test("a tap while a Space-started mic is still opening keeps that recording", async ({
    page,
    api,
  }) => {
    await controlledMic(page);
    await page.goto("/");
    await ready(page);
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(() => micState(page)).toMatchObject({ requests: 1, streams: 0 });
    // The tap arrives during the pending permission and must not be lost.
    await page.getByRole("button", { name: "Start talking" }).click();
    await page.evaluate(() => (window as unknown as W).__grant());
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    expect(await micState(page)).toMatchObject({ requests: 1, streams: 1, recorders: 1 });
    await page.getByRole("button", { name: "Stop and send" }).click();
    await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
    expect(await micState(page)).toEqual({ requests: 1, streams: 1, live: 0, recorders: 1 });
  });
  test("a recorder that fails to start reports it and releases the microphone", async ({
    page,
  }) => {
    await trackMic(page);
    await page.addInitScript(() => {
      MediaRecorder.prototype.start = () => {
        throw new DOMException("no encoder", "NotSupportedError");
      };
    });
    await page.goto("/");
    await ready(page);
    await page.getByRole("button", { name: "Start talking" }).click();
    await expect(appAlert(page)).toContainText("Could not start recording");
    expect(await liveTracks(page)).toBe(0);
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
  });

  test("leaving the page while recording releases the microphone and sends nothing", async ({
    page,
    api,
  }) => {
    await trackMic(page);
    await page.goto("/");
    await ready(page);
    await page.getByRole("button", { name: "Start talking" }).click();
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    expect(await liveTracks(page)).toBeGreaterThan(0);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/judge");
    await page.goto("/");
    await ready(page);
    expect(await liveTracks(page)).toBe(0);
    expect(api.requests.filter((r) => ["transcribe", "reply", "chat"].includes(r.path))).toEqual(
      [],
    );
    expect(errors).toEqual([]);
  });

  test("playback blocked by the browser is reported and the app stays usable", async ({
    page,
    api,
  }) => {
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.play = () =>
        Promise.reject(new DOMException("blocked", "NotAllowedError"));
    });
    await page.goto("/");
    await talk(page);
    await expect(appAlert(page)).toContainText("playback was blocked");
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    expect(api.requests.filter((r) => r.path === "chat" || r.path === "speak")).toEqual([]);
  });

  test("reloading during a request leaves a clean page and no half reply", async ({
    page,
    api,
  }) => {
    api.transcribeDelay = 1500;
    await page.goto("/");
    await talk(page);
    await expect(page.getByRole("button", { name: "Cancel reply" })).toBeVisible();
    await page.reload();
    await ready(page);
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await page.waitForTimeout(1800);
    await expect(appAlert(page)).toHaveCount(0);
    expect(api.requests.filter((r) => r.path === "reply")).toEqual([]);
  });

  test("speaking again right after an interruption never resumes the old reply", async ({
    page,
    api,
  }) => {
    api.audioSeconds = 3;
    await page.addInitScript(() => {
      const w = window as unknown as W;
      w.__playLog = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        w.__playLog.push(`${Date.now()}`);
        return play.call(this);
      };
    });
    await page.goto("/");
    await talk(page);
    await expect(page.getByRole("button", { name: "Interrupt" })).toBeVisible();
    // Interrupt and immediately speak the next turn.
    api.transcript = "nahi, back karte hain";
    api.reply = "Chest chhod diya? Chalo back, pehle lat pulldown.";
    await page.getByRole("button", { name: "Interrupt" }).click();
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Stop and send" }).click();
    await expect(page.getByTestId("speech-bubble")).toContainText("Chest chhod diya");
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible({
      timeout: 12_000,
    });
    // One clip from the cancelled reply, then the two clips of the new one.
    expect(await page.evaluate(() => (window as unknown as W).__playLog.length)).toBe(3);
    await expect(page.getByTestId("speech-bubble")).not.toContainText("Neeche");
    const users = api.requests.filter((r) => r.path === "reply");
    expect(users).toHaveLength(2);
  });

  test("hold Space still works after the mic button was clicked", async ({ page, api }) => {
    await page.goto("/");
    await talk(page);
    await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
    await expect(page.getByRole("button", { name: "Start talking" })).toBeFocused();
    await page.keyboard.down("Space");
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.waitForTimeout(600);
    await page.keyboard.up("Space");
    // Release sends once; the focused button must not also fire a click and reopen the mic.
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    expect(api.requests.filter((r) => r.path === "transcribe")).toHaveLength(2);
  });

  test("cancelling while thinking never starts a reply", async ({ page, api }) => {
    api.transcribeDelay = 1200;
    await page.goto("/");
    await talk(page);
    await page.getByRole("button", { name: "Cancel reply" }).click();
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await page.waitForTimeout(1600);
    expect(api.requests.filter((r) => r.path === "reply" || r.path === "chat")).toEqual([]);
    await expect(page.getByText(api.reply)).toHaveCount(0);
  });
});
