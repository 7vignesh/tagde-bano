import { appAlert, expect, ready, talk, test } from "./fixtures";

test.describe("conversation", () => {
  test("cancels a pending transcription without starting a reply", async ({ page, api }) => {
    api.transcribeDelay = 1500;
    await page.goto("/");
    await talk(page);
    await page.getByRole("button", { name: "Cancel reply" }).click();
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await page.waitForTimeout(1800);
    expect(api.requests.map((request) => request.path)).toEqual(["transcribe"]);
  });

  test("a silent recording is rejected before any paid request", async ({ page, api }) => {
    await page.addInitScript(() => {
      AnalyserNode.prototype.getByteTimeDomainData = (samples: Uint8Array) => {
        samples.fill(128);
      };
    });
    await page.goto("/");
    await talk(page, 1500);
    await expect(appAlert(page)).toContainText("didn't catch");
    expect(api.requests).toHaveLength(0);
  });

  test("retains the selected language across reload and localizes all starter sets", async ({
    page,
  }) => {
    await page.goto("/");
    await ready(page);
    const selector = page.getByLabel("Language");
    const starters = page.getByRole("group", { name: "Conversation starters" }).getByRole("button");
    for (const language of [
      "bn-IN",
      "gu-IN",
      "kn-IN",
      "ml-IN",
      "mr-IN",
      "od-IN",
      "pa-IN",
      "ta-IN",
      "te-IN",
      "en-IN",
      "hi-IN",
    ]) {
      await selector.selectOption(language);
      await expect(starters).toHaveCount(3);
      await expect(starters.first()).toHaveAttribute("lang", language);
    }
    await selector.selectOption("ta-IN");
    await page.reload();
    await ready(page);
    await expect(page.getByLabel("Language")).toHaveValue("ta-IN");
    await expect(starters.first()).toContainText("செஸ்ட்");
  });

  test("starters send one turn on a double tap and carry context into the fallback", async ({
    page,
    api,
  }) => {
    await page.goto("/");
    await ready(page);
    await page.getByLabel("Language").selectOption("ta-IN");
    const starters = page.getByRole("group", { name: "Conversation starters" });
    await expect(starters.getByRole("button")).toHaveCount(3);
    const chest = starters.getByRole("button", { name: "இன்னைக்கு செஸ்ட் டே" });
    await chest.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
    const back = starters.getByRole("button", { name: "அதுக்குப் பதிலா பேக் பண்ணலாமா?" });
    await expect(back).toBeEnabled();
    expect(api.requests.map((r) => r.path)).toEqual(["reply"]);

    api.stream = "before-speech";
    await back.click();
    await expect
      .poll(() => api.requests.map((r) => r.path))
      .toEqual(["reply", "reply", "chat", "speak"]);
    expect(api.requests[2].body).toMatchObject({
      language: "ta-IN",
      messages: [
        { role: "user", content: "இன்னைக்கு செஸ்ட் டே" },
        { role: "assistant", content: api.reply },
        { role: "user", content: "அதுக்குப் பதிலா பேக் பண்ணலாமா?" },
      ],
    });
  });

  test("greets on load, then runs a full voice turn", async ({ page, api }) => {
    api.transcribeDelay = 800;
    await page.goto("/");
    // Local greeting appears without any API call beyond /api/me.
    await expect(
      page
        .locator("p[aria-live=polite]")
        .filter({ hasText: /Welcome|There you are|Swagat|Mic daba/ }),
    ).toBeVisible();
    expect(api.requests).toHaveLength(0);

    await talk(page);
    await expect(page.getByLabel("Tagde Bano is thinking")).toBeVisible();
    await expect(page.getByText(api.reply)).toBeVisible();
    await expect(page.getByText("bhai aaj legs skip karte hain")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible({
      timeout: 10_000,
    });
    // Streamed path: one request for reply and speech.
    expect(api.requests.map((r) => r.path)).toEqual(["transcribe", "reply"]);
  });

  test("sends the chosen language to every stage and locks the selector while busy", async ({
    page,
    api,
  }) => {
    api.audioSeconds = 2;
    await page.goto("/");
    await ready(page);
    await page.getByLabel("Language").selectOption("ta-IN");
    await talk(page);
    await expect(page.getByRole("button", { name: "Interrupt" })).toBeVisible();
    await expect(page.getByLabel("Language")).toBeDisabled();
    const langs = api.requests.map((r) => (r.body as { language?: string }).language);
    expect(langs).toEqual(["ta-IN", "ta-IN"]);
  });

  test("tapping while he speaks interrupts and allows a new turn", async ({ page, api }) => {
    api.audioSeconds = 5;
    await page.goto("/");
    await talk(page);
    await page.getByRole("button", { name: "Interrupt" }).click();
    const stop = page.getByRole("button", { name: "Stop and send" });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(600);
    await stop.click();
    await expect(page.getByRole("button", { name: "Interrupt" })).toBeVisible();
  });

  test("hold Space to talk, release to send", async ({ page, api }) => {
    await page.goto("/");
    await ready(page);
    await page.locator("body").click({ position: { x: 5, y: 300 } });
    await page.keyboard.down("Space");
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.waitForTimeout(500);
    await page.keyboard.up("Space");
    await expect(page.getByText(api.reply)).toBeVisible();
  });

  test.describe("errors recover to idle with a friendly message", () => {
    for (const [stage, status, message] of [
      ["transcribe", 502, "STT failed"],
      ["chat", 429, "Too many requests"],
    ] as const) {
      test(`${stage} ${status}`, async ({ page, api }) => {
        api.fail[stage] = status;
        await page.goto("/");
        await talk(page);
        await expect(appAlert(page)).toContainText(message);
        await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
      });
    }

    test("empty transcript", async ({ page, api }) => {
      api.transcript = "   ";
      await page.goto("/");
      await talk(page);
      await expect(appAlert(page)).toContainText("did not catch");
      expect(api.requests.map((r) => r.path)).toEqual(["transcribe"]);
    });

    test("microphone blocked", async ({ page }) => {
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException("denied", "NotAllowedError"));
      });
      await page.goto("/");
      await ready(page);
      await page.getByRole("button", { name: "Start talking" }).click();
      await expect(appAlert(page)).toContainText("Microphone access was blocked");
    });
  });
});

test("a double tap while the mic opens starts only one recording", async ({ page, api }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    (window as unknown as { __gum: number }).__gum = 0;
    navigator.mediaDevices.getUserMedia = async (c) => {
      (window as unknown as { __gum: number }).__gum++;
      await new Promise((r) => setTimeout(r, 400));
      return real(c);
    };
  });
  await page.goto("/");
  const mic = page.getByRole("button", { name: "Start talking" });
  await expect(page.getByTestId("speech-bubble")).toBeVisible();
  await mic.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __gum: number }).__gum)).toBe(1);
  await page.getByRole("button", { name: "Stop and send" }).click();
  await expect(page.getByText(api.reply)).toBeVisible();
});

test.describe("streamed reply", () => {
  test("plays both sentences in order and shows the full reply", async ({ page, api }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __plays: number };
      w.__plays = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        w.__plays++;
        return play.call(this);
      };
    });
    await page.goto("/");
    await talk(page);
    await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible({
      timeout: 10_000,
    });
    expect(await page.evaluate(() => (window as unknown as { __plays: number }).__plays)).toBe(2);
  });

  for (const mode of ["http", "before-speech"] as const) {
    test(`falls back to the one-shot path when streaming fails (${mode})`, async ({
      page,
      api,
    }) => {
      api.stream = mode;
      await page.goto("/");
      await talk(page);
      await expect(page.getByTestId("speech-bubble")).toHaveText(api.reply);
      await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible({
        timeout: 10_000,
      });
      await expect(appAlert(page)).toHaveCount(0);
      expect(api.requests.map((r) => r.path)).toEqual(["transcribe", "reply", "chat", "speak"]);
    });
  }

  test("a failure mid-speech does not repeat what was said, and shows an error", async ({
    page,
    api,
  }) => {
    api.stream = "mid-speech";
    await page.goto("/");
    await talk(page);
    await expect(appAlert(page)).toContainText("Speech cut out");
    await expect(page.getByTestId("speech-bubble")).toHaveText(
      "Haan bhai, chest toh kal bhi maari thi.",
    );
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    expect(api.requests.map((r) => r.path)).toEqual(["transcribe", "reply"]);
  });

  test("the fallback still reports a speech failure", async ({ page, api }) => {
    api.stream = "http";
    api.fail.speak = 504;
    await page.goto("/");
    await talk(page);
    await expect(appAlert(page)).toContainText("TTS failed");
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
  });

  test("interrupting during the first sentence stops the second", async ({ page, api }) => {
    api.audioSeconds = 4;
    await page.addInitScript(() => {
      const w = window as unknown as { __plays: number };
      w.__plays = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        w.__plays++;
        return play.call(this);
      };
    });
    await page.goto("/");
    await talk(page);
    await page.getByRole("button", { name: "Interrupt" }).click();
    await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __plays: number }).__plays)).toBe(1);
    await expect(page.getByTestId("speech-bubble")).not.toContainText("Neeche");
  });

  test("budget denial does not start the paid fallback", async ({ page, api }) => {
    api.stream = "budget";
    await page.goto("/");
    await talk(page);
    await expect(appAlert(page)).toContainText("Live voice is unavailable");
    expect(api.requests.map((r) => r.path)).toEqual(["transcribe", "reply"]);
  });
});
