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
    await expect(page.getByRole("checkbox", { name: "Fill first name" })).toBeFocused();
    expect(await page.locator(".preview-row-value").evaluateAll((values) =>
      values.filter((value) => value.scrollWidth > value.clientWidth).map((value) => value.id)
    )).toEqual([]);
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

test("opens the privacy answer directly and explains what the page can read", async ({ page }) => {
  await page.getByRole("link", { name: "A little more on privacy" }).click();
  await expect(page.locator("#privacy-answer")).toBeFocused();
  const answer = page.locator("#privacy-answer + .faq-answer");
  await expect(answer).toContainText("screenshot of the active tab");
  await expect(answer).toContainText("before you submit");
  await page.reload();
  await expect(answer).toBeVisible();
});

test("starts keyboard review at the first suggestion and exposes the proposed answer", async ({ page }) => {
  await page.locator("#demo-firstName").fill("My entry");
  await page.getByRole("button", { name: "Preview autofill" }).press("Enter");
  const lastName = page.getByRole("checkbox", { name: "Fill last name" });
  await expect(lastName).toBeFocused({ timeout: 2_000 });
  await expect(lastName).toHaveAccessibleDescription("Parker");
  await page.keyboard.press("Space");
  await expect(page.locator("#fill-action")).toHaveText("Fill 4 fields");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("checkbox", { name: "Fill email address" })).toBeFocused();
});

test("leaves a usable next action when the visitor completes the last field during review", async ({ page }) => {
  const action = page.locator("#fill-action");
  await action.click();
  for (const input of await page.locator("#sample-form input:not(#demo-country)").all()) {
    await input.fill("example");
  }
  await page.locator("#demo-country").pressSequentially("Portugal");
  await expect(action).toHaveText("Try another form", { timeout: 2_000 });
  await expect(action).toBeEnabled();
  await expect(page.locator(".install-link")).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Nothing was changed.");
  await page.locator("#demo-email").clear();
  await expect(action).toHaveText("Preview autofill");
  await expect(page.getByRole("status")).toContainText("Preview autofill is available again.");
  await action.click();
  await expect(action).toHaveText("Fill 1 field");
});

test("keeps a field skipped at confirmation empty if cleared during the fill", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "Preview autofill" }).click();
  const country = page.locator("#demo-country");
  await country.fill("Portugal");
  const suggestion = page.getByRole("checkbox", { name: "Fill country" });
  await expect(suggestion).toBeDisabled();
  await expect(suggestion).not.toBeChecked();

  // Pause the animation so the edit reliably lands before the first write.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
  await page.getByRole("button", { name: "Fill 5 fields" }).press("Enter");
  await country.clear();
  await page.clock.runFor(2_000);
  await expect(page.getByRole("button", { name: "Undo fill" })).toBeVisible();
  await expect(country).toHaveValue("", { timeout: 2_000 });
  await expect(page.getByRole("status")).toContainText("5 fields filled.");
});
