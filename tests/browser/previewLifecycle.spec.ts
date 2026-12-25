import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const base = "http://127.0.0.1:8765/fixtures/";
const overlay = "[data-formpilot-overlay='true']";

async function preview(page: Page, extensionId: string, tabId: number) {
  const popup = await page.context().newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  await expect(page.locator(overlay)).toHaveCount(1);
  await page.bringToFront();
  return popup;
}

// The extension deliberately mounts into a closed shadow root. Interact with
// the actual controls through the accessibility tree, as a keyboard user would.
async function focusButton(page: Page, name: string) {
  await page.bringToFront();
  await page.waitForFunction(() => document.hasFocus());
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const button = nodes.find((node) => node.role?.value === "button" && node.name?.value === name);
  expect(button?.backendDOMNodeId, `Accessible button ${name}`).toBeDefined();
  await cdp.send("DOM.focus", { backendNodeId: button!.backendDOMNodeId! });
  await cdp.detach();
}

async function fill(page: Page, count: number, outcome: string) {
  await focusButton(page, `Fill (${count})`);
  await page.keyboard.press("Enter");
  const cdp = await page.context().newCDPSession(page);
  await expect.poll(async () => {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    return nodes.filter((node) => node.role?.value === "StaticText")
      .map((node) => node.name?.value).join(" ");
  }, { timeout: 25_000 }).toContain(outcome);
  await cdp.detach();
}

async function requestCount(popup: Page) {
  return popup.evaluate(async () => (await chrome.storage.session.getKeys())
    .filter((key) => key.startsWith("activeRequest:")).length);
}

test("refreshing a wizard step replaces the preview and Escape clears the request", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "wizard/linear.html");
  const popup = await preview(page, extensionId, tabId);
  const firstId = await popup.locator("main").getAttribute("data-request-id");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("[name=given]")).toHaveValue("Avery");
  await expect(page.locator("[name=email]")).toHaveValue("");
  await page.getByRole("button", { name: "Next" }).click();
  await popup.getByRole("button", { name: "Refresh preview" }).click();
  await expect(popup.locator("main")).toHaveAttribute("data-request-id", /.+/);
  await expect(popup.locator("main")).not.toHaveAttribute("data-request-id", firstId!);
  await expect.poll(() => requestCount(popup)).toBe(1);
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("[name=email]")).toHaveValue("avery.example@example.com");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Escape");
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
  expect(page.url()).toBe(base + "wizard/linear.html");
});

test("rechecks changed and user-filled controls before writing and reports partial success", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "password";
    input.value = "synthetic-prefill";
    document.body.append(input);
  });
  const popup = await preview(page, extensionId, tabId);
  expect(await popup.evaluate(async () =>
    JSON.stringify(await chrome.storage.session.get(null)).includes("synthetic-prefill")
  )).toBe(false);
  await page.evaluate(() => {
    document.querySelector<HTMLInputElement>("#first")!.type = "password";
    document.querySelector<HTMLInputElement>("#last")!.readOnly = true;
    document.querySelector<HTMLInputElement>("#phone")!.value = "user edit";
    document.querySelector<HTMLOptionElement>('option[value="US"]')!.disabled = true;
  });
  await fill(page, 5, "Verified 1 of 5.");
  await expect(page.locator("#first")).toHaveValue("");
  await expect(page.locator("#last")).toHaveValue("");
  await expect(page.locator("#phone")).toHaveValue("user edit");
  await expect(page.locator("#country")).toHaveValue("");
  await expect(page.locator("#email")).toHaveValue("avery.example@example.com");
});

test("reports a cleared value and does not learn it", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "hostile/clears-on-blur.html");
  const popup = await preview(page, extensionId, tabId);
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("#email")).toHaveValue("");
  expect(await popup.evaluate(async () => (await chrome.storage.local.get("cache:v2"))["cache:v2"] ?? [])).toEqual([]);
});

test("uses a delayed owned listbox and never presses Enter or submits the form", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "aria/combobox.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <input role="combobox" aria-label="Country" aria-controls="countries" />
      <div role="listbox" id="countries"></div>
      <input role="combobox" aria-label="Country" aria-controls="missing" />
    </form>`;
    const input = document.querySelector("input")!;
    document.querySelector("form")!.onsubmit = (event) => {
      event.preventDefault();
      document.body.dataset.submit = "true";
    };
    document.querySelector("form")!.onkeydown = (event) => {
      if (event.key === "Enter") document.body.dataset.enter = "true";
    };
    input.onclick = () => setTimeout(() => {
      const owner = document.querySelector("#countries")!;
      owner.innerHTML = '<button role="option">United States</button><div role="option">United States</div>';
      owner.querySelector("div")!.onclick = () => { input.value = "United States"; };
    }, 100);
  });
  await preview(page, extensionId, tabId);
  await fill(page, 2, "Verified 1 of 2.");
  await expect(page.locator("input").first()).toHaveValue("United States");
  await expect(page.locator("input").last()).toHaveValue("");
  expect(await page.evaluate(() => ({ ...document.body.dataset }))).toEqual({});
});

test("unlocks an encrypted profile and dismisses its preview on lock", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  const options = await page.context().newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const passphrase = crypto.randomUUID();
  await options.getByLabel("Given name", { exact: true }).fill("Taylor");
  await options.getByLabel("Encrypt local profile").check();
  await options.getByLabel("New passphrase").fill(passphrase);
  await options.getByLabel("Confirm passphrase").fill(passphrase);
  await options.getByRole("button", { name: "Save", exact: true }).click();
  await options.getByRole("button", { name: "Lock profile" }).click();
  await expect(options.getByRole("heading", { name: "Unlock your profile" })).toBeVisible();
  expect(await options.evaluate(async () => {
    const stored = await chrome.storage.local.get(["profile", "profile:encrypted"]);
    return !stored.profile && !!stored["profile:encrypted"];
  })).toBe(true);
  const locked = await page.context().newPage();
  await locked.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(locked.getByRole("button", { name: "Unlock profile" })).toBeEnabled();
  await options.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await options.getByRole("button", { name: "Unlock profile" }).click();
  await expect(options.getByLabel("Given name", { exact: true })).toHaveValue("Taylor");
  const popup = await preview(page, extensionId, tabId);
  await fill(page, 5, "Filled and verified 5 fields.");
  await expect(page.locator("#first")).toHaveValue("Taylor");
  await options.getByRole("button", { name: "Lock profile" }).click();
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("prefers the eligible frame and reports a removed frame instead of filling its replacement", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "frames/top.html");
  await page.locator("#top-email").fill("keep@example.invalid");
  await expect(page.frameLocator("iframe").locator("#child-email")).toBeVisible();
  const popup = await preview(page, extensionId, tabId);
  await page.evaluate(() => {
    const frame = document.querySelector("iframe")!;
    frame.replaceWith(frame.cloneNode());
  });
  await expect(page.frameLocator("iframe").locator("#child-email")).toBeVisible();
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("#top-email")).toHaveValue("keep@example.invalid");
  await expect(page.frameLocator("iframe").locator("#child-email")).toHaveValue("");
  await page.reload();
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("respects explicit radio form ownership and preserves an unrelated checked choice", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `
      <form id="profile"><input type="radio" aria-label="Gender" name="gender" value="Female"></form>
      <input type="radio" id="associated" form="profile" name="gender" value="Non-binary">
      <input type="radio" id="separate" name="gender" value="Non-binary" checked>`;
  });
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#associated")).toBeChecked();
  await expect(page.locator("#separate")).toBeChecked();
});
