import { expect, ready, test } from "./fixtures";

const card = (page: import("@playwright/test").Page) => page.getByTestId("commitment");

test.describe("daily commitments", () => {
  test("make a promise, see it on the week strip, then check in and undo", async ({
    page,
    api,
  }) => {
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(card(page)).toContainText("What's the plan today?");
    await card(page).getByRole("button", { name: "Make a promise" }).click();

    const sheet = page.getByRole("form", { name: "Plan for today" });
    await sheet.getByRole("button", { name: "Legs" }).click();
    await sheet.getByLabel("Time").fill("19:00");
    await sheet.getByRole("button", { name: "Promise", exact: true }).click();

    await expect(card(page)).toContainText("Today: Legs at 19:00");
    await expect(card(page).getByLabel("Friday (today): planned")).toBeVisible();
    expect(api.plans).toEqual([
      { date: "2026-12-25", kind: "workout", focus: "Legs", time: "19:00" },
    ]);

    await card(page).getByRole("button", { name: "I went!" }).click();
    await expect(card(page)).toContainText("Proud of you");
    await expect(card(page).getByLabel("Friday (today): went to the gym")).toBeVisible();
    // He celebrates locally: cheer and a line, with no API call.
    await expect(page.getByTestId("speech-bubble")).toHaveText(
      /champ|Shabaash|Proud|Let's go|kar sakta|baat/,
    );
    expect(api.requests.filter((r) => ["reply", "chat", "speak"].includes(r.path))).toHaveLength(0);

    await card(page).getByRole("button", { name: "Undo" }).click();
    await expect(card(page).getByLabel("Friday (today): planned")).toBeVisible();
    expect(api.visits).toEqual([]);
  });

  test("reschedule today's plan", async ({ page, api }) => {
    api.plans = [{ date: "2026-12-25", kind: "workout", focus: "Chest", time: "07:00" }];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(card(page)).toContainText("Chest at 07:00");
    await card(page).getByRole("button", { name: "Reschedule" }).click();
    const sheet = page.getByRole("form", { name: "Plan for today" });
    await expect(sheet.getByRole("button", { name: "Chest" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await sheet.getByLabel("Time").fill("20:30");
    await sheet.getByRole("button", { name: "Promise", exact: true }).click();
    await expect(card(page)).toContainText("Chest at 20:30");
    expect(api.plans).toHaveLength(1);
  });

  test("a planned rest day keeps the streak and is shown as rest", async ({ page, api }) => {
    api.visits = ["2026-12-23", "2026-12-24"];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await card(page).getByRole("button", { name: "Make a promise" }).click();
    await page
      .getByRole("form", { name: "Plan for today" })
      .getByRole("button", { name: "Rest day" })
      .click();
    await expect(card(page)).toContainText("Rest day today");
    await expect(card(page).getByLabel("Friday (today): planned rest")).toBeVisible();
    await expect(card(page).getByLabel("3 day streak")).toBeVisible();
  });

  test("follows up on yesterday's missed plan without blame, and logs it if they went", async ({
    page,
    api,
  }) => {
    api.visits = ["2026-12-22"];
    api.plans = [{ date: "2026-12-24", kind: "workout", focus: "Back", time: "18:00" }];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(page.getByTestId("speech-bubble")).toContainText("Back (18:00)");
    await expect(page.getByTestId("speech-bubble")).not.toHaveText(/lazy|shame|fail/i);
    await expect(card(page)).toContainText("Yesterday: Back at 18:00. Did you go?");
    await expect(card(page).getByLabel("Thursday: planned, not logged")).toBeVisible();
    await card(page).getByRole("button", { name: "Yes, I went" }).click();
    await expect(card(page).getByLabel("Thursday: went to the gym")).toBeVisible();
    expect(api.visits).toContain("2026-12-24");
  });

  test("asks whether it happened once the planned time has passed", async ({ page, api }) => {
    api.plans = [{ date: "2026-12-25", kind: "workout", focus: null, time: "08:00" }];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(card(page)).toContainText("Did it happen?");
    await expect(card(page).getByRole("button", { name: "Yes, done" })).toBeVisible();
  });

  test("after training, invites planning tomorrow and offers a calendar reminder", async ({
    page,
    api,
  }) => {
    api.visits = ["2026-12-25"];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await card(page).getByRole("button", { name: "Plan tomorrow" }).click();
    const sheet = page.getByRole("form", { name: "Plan for tomorrow" });
    await sheet.getByRole("button", { name: "Arms" }).click();
    await sheet.getByLabel("Time").fill("06:30");
    await sheet.getByRole("button", { name: "Promise", exact: true }).click();
    await expect(card(page)).toContainText("Tomorrow: Arms at 06:30");

    const download = page.waitForEvent("download");
    await card(page).getByRole("button", { name: "Remind me" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("tagde-bano-2026-12-26.ics");
    const ics = await (await file.createReadStream()).toArray();
    const text = Buffer.concat(ics).toString("utf8");
    expect(text).toContain("DTSTART:20261226T063000");
    expect(text).toContain("SUMMARY:Gym with Tagde Bano: Arms");
    expect(api.requests.filter((r) => r.path === "plan")).toHaveLength(1);
  });

  test("the card hides while talking so the character stays in focus", async ({ page, api }) => {
    api.audioSeconds = 2;
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(card(page)).toBeVisible();
    await page.getByRole("button", { name: "Start talking" }).click();
    await expect(card(page)).toHaveCount(0);
  });

  test("week strip and buttons are labelled for screen readers", async ({ page, api }) => {
    api.visits = ["2026-12-24"];
    await page.goto("/");
    await ready(page);
    await page.getByText("Plan & progress", { exact: true }).click();
    const days = card(page).getByRole("list", { name: "Last 7 days" }).getByRole("listitem");
    await expect(days).toHaveCount(7);
    await expect(days.last()).toHaveAttribute("aria-label", "Friday (today): nothing planned");
  });
});
