import { test, expect, fill, focusButton } from "./fixtures";

async function fillViaPopup(
  page: import("@playwright/test").Page,
  extensionId: string,
  tabId: number
): Promise<void> {
  const popup = await page.context().newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.locator("p")).toHaveText("Preview ready.");
  await popup.evaluate(async () => {
    const all = await chrome.storage.session.get(null);
    const request = Object.values(all).find(
      (value) => Boolean(value && typeof value === "object" && "plan" in value)
    ) as {
      requestId: string;
      plan: {
        selectedFormKey?: string;
        entries: Array<{
          fieldId: string;
          formKey?: string;
          profileKey: string;
          transform: string;
          value: string;
          status: string;
        }>;
      };
    } | undefined;
    if (!request) throw new Error("active FormPilot request missing");
    const entries = request.plan.entries.filter((entry) => entry.status === "ready");
    await chrome.runtime.sendMessage({
      kind: "EXECUTE_REQUEST",
      requestId: request.requestId,
      selections: entries.map((entry) => ({
        fieldId: entry.fieldId,
        enabled: true,
        profileKey: entry.profileKey,
        transform: entry.transform,
        value: entry.value
      }))
    });
  });
  await popup.close();
}

test("fills plain fixture through popup and background routing", async ({
  openTarget,
  extensionId
}) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/plain/contact.html"
  );
  await fillViaPopup(page, extensionId, tabId);

  await expect(page.locator("#first")).toHaveValue("Avery");
  await expect(page.locator("#last")).toHaveValue("Example");
  await expect(page.locator("#email")).toHaveValue("avery.example@example.com");
  await expect(page.locator("#country")).toHaveValue("US");
  await expect(page.locator("[data-formpilot-overlay='true']")).toHaveCount(1);
});

test("keeps Fill action visible and clickable for long previews", async ({
  openTarget,
  extensionId
}) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/plain/contact.html"
  );
  await page.evaluate(() => {
    document.body.innerHTML = `
      <form>
        <label for="first">First name</label>
        <input id="first" autocomplete="given-name" />
        <label for="last">Last name</label>
        <input id="last" autocomplete="family-name" />
        <label for="email">Email</label>
        <input id="email" type="email" autocomplete="email" />
      </form>
    `;
    const form = document.querySelector("form")!;
    for (let index = 0; index < 40; index += 1) {
      const label = document.createElement("label");
      label.textContent = `Extra email ${index + 1}`;
      const input = document.createElement("input");
      input.type = "email";
      input.name = `extra-email-${index + 1}`;
      label.append(input);
      form.append(label);
    }
  });

  const popup = await page.context().newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.locator("p")).toHaveText("Preview ready.");
  await popup.close();
  await expect(page.locator("[data-formpilot-overlay='true']")).toHaveCount(1);

  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const fillButton = nodes.find(
    (node) =>
      node.role?.value === "button" &&
      typeof node.name?.value === "string" &&
      node.name.value.startsWith("Fill (")
  );
  const backendNodeId = fillButton?.backendDOMNodeId;
  if (backendNodeId === undefined) throw new Error("Fill button missing from accessibility tree");

  const { model } = await cdp.send("DOM.getBoxModel", {
    backendNodeId
  });
  const xs = model.border.filter((_, index) => index % 2 === 0);
  const ys = model.border.filter((_, index) => index % 2 === 1);
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...ys)).toBeLessThanOrEqual(viewport!.height);

  await page.mouse.click(
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2
  );
  await expect(page.locator("#email")).toHaveValue("avery.example@example.com");
});

test("fills top and cross-origin child frames without collisions", async ({
  openTarget,
  extensionId
}) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/frames/top.html"
  );
  await page.setViewportSize({ width: 320, height: 480 });
  const popup = await page.context().newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  const child = page.frames().find((frame) => frame.url().includes("localhost:8766"));
  expect(child).toBeDefined();
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#top-email")).toHaveValue("avery.example@example.com");
  await expect(child!.locator("#child-email")).toHaveValue("");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab");
  await page.keyboard.press("h"); // The embedded form starts with its http origin.
  expect((await focusButton(page, "Fill (1)")).description?.value)
    .toBe("Embedded form on http://localhost:8766");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(child!.locator("#child-email")).toHaveValue("avery.example@example.com");
});

test("keeps policy-protected controls unchanged", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/regressions/policy.html"
  );
  await fillViaPopup(page, extensionId, tabId);

  await expect(page.locator("#safe-email")).toHaveValue("avery.example@example.com");
  await expect(page.locator("#prefilled")).toHaveValue("keep me");
  await expect(page.locator("#trap")).toHaveValue("");
  await expect(page.locator("input[type='checkbox']")).not.toBeChecked();
  await expect(page.locator("#upload")).toHaveValue("");
});

test("re-resolves controlled replacement fields", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/reactive/replacement.html"
  );
  await fillViaPopup(page, extensionId, tabId);
  await expect(page.locator("#reactive-email")).toHaveValue("avery.example@example.com");
});

test("fills below-fold formless controls and placeholder selects without submission", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<main style="padding-top:2000px">
      <label>Email<input id="email" autocomplete="email"></label>
      <label>Country<select id="country" autocomplete="country">
        <option value="placeholder">Choose…</option><option value="US">United States</option>
      </select></label><input id="password" type="password"></main>`;
  });
  const before = page.url();
  await fillViaPopup(page, extensionId, tabId);
  await expect(page.locator("#email")).toHaveValue("avery.example@example.com");
  await expect(page.locator("#country")).toHaveValue("US");
  await expect(page.locator("#password")).toHaveValue("");
  expect(page.url()).toBe(before);
});

test("fills a same-origin iframe form", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<iframe title="same-origin" src="/fixtures/frames/child.html"></iframe>`;
  });
  await expect(page.frameLocator("iframe").locator("#child-email")).toBeVisible();
  await fillViaPopup(page, extensionId, tabId);
  await expect(page.frameLocator("iframe").locator("#child-email")).toHaveValue("avery.example@example.com");
});

test("opens profile settings from an empty-profile action", async ({ context, extensionId }) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.evaluate(async () => {
    await chrome.storage.local.set({ profile: {
      version: 1, identity: { givenName: "", familyName: "" },
      contact: { emails: [], phones: [] }, addresses: [], custom: []
    } });
  });
  await popup.reload();
  await expect(popup.locator("main")).toHaveAttribute("data-profile-fields", "0");
  await expect(popup.getByRole("button", { name: "Create profile" })).toBeEnabled();
  const settingsPage = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Create profile" }).click();
  const settings = await settingsPage;
  await settings.waitForURL(`chrome-extension://${extensionId}/options.html`);
  await expect(popup.locator("p")).toHaveText("Start with a name or email. You can add more details later.");
});
