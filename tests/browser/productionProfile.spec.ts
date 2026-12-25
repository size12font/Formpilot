import { expect, fill, focusButton, requestCount, test } from "./fixtures";

test("a clean install can save one field, edit a preview once, and delete its local data", async ({
  context, extensionId, openTarget
}) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  const newPage = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Create profile" }).click();
  const editor = await newPage;
  const name = editor.getByLabel("Given name", { exact: true });
  await expect(name).toHaveValue("");
  await editor.setViewportSize({ width: 375, height: 750 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await name.fill("Avery");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  await editor.reload();
  await expect(name).toHaveValue("Avery");

  await popup.reload();
  await expect(popup.locator("main")).toHaveAttribute("data-profile-fields", "1");
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  await expect(page.locator("#first")).toHaveValue("");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab"); // Include first name
  await page.keyboard.press("Tab"); // Edit first name
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Taylor");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#first")).toHaveValue("Taylor");
  await expect(page.locator("#last")).toHaveValue("");
  await expect(page.locator("#country")).toHaveValue("");
  await editor.reload();
  await expect(name).toHaveValue("Avery");

  editor.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "Delete profile" }).click();
  await expect(name).toHaveValue("");
  await expect(page.locator("[data-formpilot-overlay]")).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
  expect(await popup.evaluate(() => chrome.storage.local.getKeys())).toEqual([]);
  await popup.reload();
  await expect(popup.getByRole("button", { name: "Create profile" })).toBeVisible();
});
