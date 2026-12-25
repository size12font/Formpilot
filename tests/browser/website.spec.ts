import { expect, test } from "@playwright/test";
import { preview, type PreviewServer } from "vite";

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ root: "website", preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => { await server?.close(); });
test.use({ launchOptions: { args: ["--mute-audio"] } });

test.beforeEach(async ({ page }) => {
  const origin = server.resolvedUrls!.local[0]!;
  await page.route("**/*", (route) =>
    route.request().url().startsWith(origin) ? route.continue() : route.abort()
  );
  await page.goto(origin);
});

for (const width of [320, 1360]) {
  test(`opens the installation guide by keyboard after a fill at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page).toHaveTitle(/FormPilot/);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /FormPilot/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /FormPilot/);
    const guide = page.locator(".install-guide");
    const link = page.getByRole("link", { name: "Try the Chrome preview" });
    await expect(link).toBeHidden();
    await page.getByRole("button", { name: "Preview autofill" }).click();
    await page.getByRole("button", { name: "Fill 6 fields" }).press("Enter");
    await expect(page.getByRole("button", { name: "Undo fill" })).toBeFocused();
    await expect(link).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(guide.locator("summary")).toBeFocused();
    await expect(guide.locator("pre")).toBeInViewport();
    await expect(guide.locator("pre")).toHaveText("pnpm install --frozen-lockfile\npnpm build");
    await expect(guide).toContainText("dist/chrome-mv3");
    await expect(guide.getByRole("link")).toHaveAttribute("href", "https://github.com/size12font/Formpilot");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await guide.locator("summary").press("Enter");
    await expect(guide.locator("pre")).toBeHidden();
    await link.click(); // Same fragment, no hashchange event.
    await expect(guide.locator("pre")).toBeVisible();

    await page.locator("#demo-city").fill("Lisbon");
    await page.getByRole("button", { name: "Undo fill" }).click();
    await expect(link).toBeHidden();
    await expect(page.locator("#sample-progress")).toHaveText("1 of 6 filled");
    await expect(page.locator("#demo-city")).toHaveValue("Lisbon");
    await page.reload();
    await expect(guide.locator("pre")).toBeVisible();
  });
}

test("distinguishes a completed demo from prefilled, edited and cancelled runs", async ({ page }) => {
  const action = page.locator("#fill-action");
  const link = page.locator(".install-link");
  for (const input of await page.locator("#sample-form input").all()) await input.fill("example");
  await action.click();
  await expect(link).toBeHidden();
  await page.locator("#demo-city").clear();
  await action.click();
  await expect(action).toHaveText("Fill 1 field");
  await action.press("Enter");
  await expect(link).toBeVisible();
  await expect(action).toBeFocused();
  await expect(page.getByRole("status")).toContainText("1 field filled.");
  await page.getByRole("tab", { name: "Delivery" }).click();
  await expect(link).toBeHidden();
  await action.click();
  await action.click();
  await page.getByRole("tab", { name: "Application" }).click();
  await expect(page.locator(".demo-shell")).toHaveAttribute("data-state", "idle");
  await expect(link).toBeHidden();
  await expect(page.locator("#sample-progress")).toHaveText("0 of 6 filled");
});
