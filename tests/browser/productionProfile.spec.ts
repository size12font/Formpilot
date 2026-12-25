import { expect, fill, focusButton, requestCount, test } from "./fixtures";

test.use({ build: "production" });

test("offers repair for malformed legacy custom fields and preserves the original until save", async ({
  context, extensionId
}) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const legacy = {
    version: 1,
    identity: { givenName: "Taylor", familyName: "" },
    contact: { emails: [], phones: [] },
    addresses: [],
    custom: [{ key: "team", value: "Example" }]
  };
  await popup.evaluate((profile) => chrome.storage.local.set({ profile }), legacy);
  await popup.reload();
  const next = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Review profile" }).click();
  const editor = await next;
  const custom = editor.getByLabel("Custom fields (JSON)");
  await expect(custom).toHaveValue(JSON.stringify(legacy.custom, null, 2));
  const save = editor.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(custom).toBeFocused();
  expect(await editor.evaluate(() => chrome.storage.local.get("profile"))).toEqual({ profile: legacy });
  const corrected = [{ ...legacy.custom[0], label: "Team" }];
  await custom.fill(JSON.stringify(corrected));
  await save.click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  expect(await editor.evaluate(() => chrome.storage.local.get("profile"))).toEqual({
    profile: { ...legacy, custom: corrected }
  });
  await popup.reload();
  await expect(popup.getByRole("button", { name: "Preview this form" })).toBeVisible();
});

test("resolves conflicting email defaults and uses the saved choice on the next form", async ({
  context, extensionId, openTarget
}) => {
  const editor = await context.newPage();
  await editor.goto(`chrome-extension://${extensionId}/options.html`);
  await editor.setViewportSize({ width: 320, height: 720 });
  const imported = {
    version: 1,
    identity: { givenName: "", familyName: "" },
    contact: {
      emails: ["first", "second"].map((name) => ({
        label: "work", value: `${name}@example.invalid`, primary: true
      })),
      phones: []
    },
    addresses: [], custom: []
  };
  await editor.locator('input[type="file"]').setInputFiles({
    name: "example.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(imported))
  });
  const choice = editor.getByRole("combobox", { name: "Primary email" });
  await expect(choice).toHaveValue("");
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await choice.selectOption({ label: "2 (work)" });
  await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(editor.getByRole("status")).toContainText("Saved.");
  await editor.reload();
  await expect(choice).toHaveValue("1");

  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  await expect(page.locator("#email")).toHaveValue("");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#email")).toHaveValue("second@example.invalid");
});

test("a stale editor cannot turn off encryption after a passphrase change", async ({ context, extensionId }) => {
  const editor = await context.newPage();
  const url = `chrome-extension://${extensionId}/options.html`;
  await editor.goto(url);
  const name = editor.getByLabel("Given name", { exact: true });
  const save = editor.getByRole("button", { name: "Save", exact: true });
  async function choosePassphrase(phrase: string) {
    await editor.getByLabel("New passphrase").fill(phrase);
    await editor.getByLabel("Confirm passphrase").fill(phrase);
    await save.click();
    await expect(editor.getByRole("status")).toContainText("Saved.");
    await expect(editor.getByLabel("New passphrase")).toHaveValue("");
  }
  await name.fill("Taylor");
  await editor.getByLabel("Encrypt local profile").check();
  await choosePassphrase(crypto.randomUUID());
  const stale = await context.newPage();
  await stale.goto(url);
  await expect(stale.getByLabel("Encrypt local profile")).toBeChecked();
  await stale.getByLabel("Encrypt local profile").uncheck();
  await expect(stale.getByText("Saving will store this profile without encryption.")).toBeVisible();
  const replacement = crypto.randomUUID();
  await choosePassphrase(replacement);
  await stale.getByRole("button", { name: "Save", exact: true }).click();
  await expect(stale.getByRole("alert")).toContainText("Another tab changed");
  expect(await stale.evaluate(async () => (await chrome.storage.local.get("profile")).profile)).toBeUndefined();

  await editor.getByRole("button", { name: "Lock profile" }).click();
  await expect(stale.getByLabel("Passphrase", { exact: true })).toBeVisible();
  await editor.getByLabel("Passphrase", { exact: true }).fill(replacement);
  await editor.getByRole("button", { name: "Unlock profile" }).click();
  await expect(name).toHaveValue("Taylor");
  await name.fill("Avery");
  await save.click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  await editor.reload();
  await expect(name).toHaveValue("Avery");
  const simulate = editor.getByLabel("Simulate typing");
  await simulate.press("Space");
  await expect(simulate).toBeChecked();
  await save.click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  await editor.reload();
  await expect(simulate).toBeChecked();
});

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
  await expect(editor.getByLabel("Email", { exact: true })).toBeVisible();
  const passport = editor.getByLabel("Passport number", { exact: true });
  await expect(passport).toBeHidden();
  await editor.locator("summary").filter({ hasText: "Documents" }).click();
  await expect(passport).toBeVisible();
  await name.fill("Avery");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  await editor.reload();
  await expect(name).toHaveValue("Avery");

  await popup.reload();
  await expect(popup.locator("main")).toHaveAttribute("data-profile-fields", "1");
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  await expect(page.locator("[data-formpilot-overlay]")).toHaveCount(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-formpilot-ready");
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
  expect(await popup.evaluate(async () => (await chrome.storage.local.get("cache:v2"))["cache:v2"] ?? [])).toEqual([]);

  editor.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "Delete profile" }).click();
  await expect(name).toHaveValue("");
  await expect(page.locator("[data-formpilot-overlay]")).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
  expect(await popup.evaluate(() => chrome.storage.local.getKeys())).toEqual([]);
  await popup.reload();
  await expect(popup.getByRole("button", { name: "Create profile" })).toBeVisible();
});

test("shows imported records, requires valid dates and protects a newer profile from stale deletion", async ({
  context, extensionId
}) => {
  const editor = await context.newPage();
  const url = `chrome-extension://${extensionId}/options.html`;
  await editor.goto(url);
  const imported = {
    version: 1,
    identity: { givenName: "Taylor", familyName: "Example", dateOfBirth: "2001-02-29" },
    contact: {
      emails: [{ label: "work", value: "work@example.invalid" }, { label: "home", value: "home@example.invalid" }],
      phones: []
    },
    addresses: [], custom: []
  };
  await editor.locator('input[type="file"]').setInputFiles({
    name: "example.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(imported))
  });
  await expect(editor.getByLabel("Email 2 (home)")).toHaveValue("home@example.invalid");
  const date = editor.getByLabel("Date of birth");
  await expect(date).toHaveValue("2001-02-29");
  const save = editor.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(date).toBeFocused();
  expect(await editor.evaluate(async () => (await chrome.storage.local.get("profile")).profile)).toBeUndefined();
  await date.fill("2000-02-29");
  await save.click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  const stale = await context.newPage();
  await stale.goto(url);
  await expect(stale.getByLabel("Date of birth")).toHaveValue("2000-02-29");
  await editor.getByLabel("Email 2 (home)").fill("updated@example.invalid");
  await save.click();
  await expect(editor.getByRole("status")).toContainText("Saved.");
  stale.once("dialog", (dialog) => dialog.accept());
  await stale.getByRole("button", { name: "Delete profile" }).click();
  await expect(stale.getByRole("alert")).toContainText("Another tab changed");
  await stale.reload();
  await expect(stale.getByLabel("Email 2 (home)")).toHaveValue("updated@example.invalid");
});
