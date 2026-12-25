import { expect, ready, talk, test } from "./fixtures";

test.describe("stage and accessibility", () => {
  test("draws the 3D gym with no page errors", async ({ page, api }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto("/");
    const canvas = page.locator("canvas");
    await expect(canvas).toBeVisible();
    const vp = page.viewportSize()!;
    await expect
      .poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width))
      .toBeGreaterThanOrEqual(vp.width);
    api.gesture = "flex";
    await talk(page);
    await expect(page.getByText(api.reply)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("works without WebGL", async ({ page }) => {
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error narrowing the overloads is not useful here
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        return type.startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
    });
    await page.goto("/");
    await expect(page.locator("canvas")).toHaveCount(0);
    await talk(page);
    await expect(
      page
        .getByRole("button", { name: "Interrupt" })
        .or(page.getByRole("button", { name: "Start talking" })),
    ).toBeVisible();
  });

  test("controls are reachable by keyboard and labelled", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Language")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Start talking" })).toBeFocused();
    await expect(page.getByRole("status")).toContainText("Tap the mic");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tagde Bano");
  });

  test("nothing overflows the viewport", async ({ page }) => {
    await page.goto("/");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
