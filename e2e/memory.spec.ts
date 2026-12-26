import { expect, ready, test } from "./fixtures";

test.describe("memory and accountability", () => {
  test("corrects a saved preference and retains it after reload", async ({ page, api }) => {
    api.me.memories = [{ id: 1, content: "Trains at 7am", category: "general" }];
    await page.goto("/");
    await ready(page);
    await page.getByText("Bro's notes on you").click();
    await expect(
      page.getByRole("button", { name: "Correct note: Trains at 7am" }),
    ).toBeInViewport();
    await page.getByRole("button", { name: "Correct note: Trains at 7am" }).click();
    await page.getByRole("textbox", { name: "Remembered note", exact: true }).fill("Trains at 7pm");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("list", { name: "Things Tagde Bano remembers" })).toContainText(
      "Trains at 7pm",
    );
    await page.reload();
    await ready(page);
    await page.getByText("Bro's notes on you").click();
    await expect(page.getByRole("list", { name: "Things Tagde Bano remembers" })).toContainText(
      "Trains at 7pm",
    );
    await expect(page.getByRole("list", { name: "Things Tagde Bano remembers" })).not.toContainText(
      "7am",
    );
  });

  test("greets a returning user by streak and shows the badge", async ({ page, api }) => {
    api.visits = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
    api.me.memories = [{ id: 1, content: "Trains after office", category: "general" }];
    await page.goto("/");
    await page.getByText("Plan & progress", { exact: true }).click();
    await expect(page.getByTestId("commitment").getByLabel("4 day streak")).toBeVisible();
    await expect(page.getByTestId("speech-bubble")).toContainText("4");
    await page.getByText("Bro's notes on you").click();
    await expect(page.getByRole("list", { name: "Things Tagde Bano remembers" })).toContainText(
      "Trains after office",
    );
  });

  test("health consent is off by default and toggles", async ({ page, api }) => {
    await page.goto("/");
    await ready(page);
    await page.getByText("Bro's notes on you").click();
    const consent = page.getByRole("checkbox", { name: /health details/ });
    await expect(consent).not.toBeChecked();
    await consent.click();
    await expect(consent).toBeChecked();
    expect(api.me.healthConsent).toBe(true);
    await consent.click();
    await expect(consent).not.toBeChecked();
    expect(api.me.healthConsent).toBe(false);
  });

  test("forget me asks first, then clears everything", async ({ page, api }) => {
    api.visits = ["2026-12-24", "2026-12-25"];
    api.me.memories = [{ id: 1, content: "Gym at 7am", category: "general" }];
    await page.goto("/");
    await ready(page);
    await page.getByText("Bro's notes on you").click();
    page.once("dialog", (d) => d.dismiss());
    await page.getByRole("button", { name: "Forget me" }).click();
    await expect(page.getByText("Gym at 7am")).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Forget me" }).click();
    await expect(page.getByText("Nothing yet.")).toBeVisible();
    await expect(page.getByLabel(/day streak/)).toHaveCount(0);
  });

  test("the panel hides when memory is not configured", async ({ page, api }) => {
    api.me.enabled = false;
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Start talking" })).toBeVisible();
    await expect(page.getByText("Bro's notes on you")).toHaveCount(0);
  });
});
