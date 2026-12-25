import { appAlert, expect, ready, talk, test } from "./fixtures";

test.describe("conversation", () => {
  test("greets on load, then runs a full voice turn", async ({ page, api }) => {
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
    expect(api.requests.map((r) => r.path)).toEqual(["transcribe", "chat", "speak"]);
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
    expect(langs).toEqual(["ta-IN", "ta-IN", "ta-IN"]);
  });

  test("tapping while he speaks interrupts and allows a new turn", async ({ page, api }) => {
    api.audioSeconds = 5;
    await page.goto("/");
    await talk(page);
    await page.getByRole("button", { name: "Interrupt" }).click();
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await talk(page);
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
      ["speak", 504, "TTS failed"],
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
  await mic.click();
  await mic.click();
  await expect(page.getByRole("button", { name: "Stop and send" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __gum: number }).__gum)).toBe(1);
  await page.getByRole("button", { name: "Stop and send" }).click();
  await expect(page.getByText(api.reply)).toBeVisible();
});
