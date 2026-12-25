import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";

export const test = base.extend<{
  build: "qa" | "production";
  context: BrowserContext;
  extensionId: string;
  openTarget: (path: string) => Promise<{ page: Page; tabId: number }>;
}>({
  build: "qa",
  context: async ({ build }, use) => {
    const extensionPath = resolve(build === "qa" ? ".output/qa" : "dist", "chrome-mv3");
    await mkdir("test-results", { recursive: true });
    const userDataDir = await mkdtemp(resolve("test-results", "formpilot-qa-"));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      args: [
        "--mute-audio",
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`
      ]
    });
    try {
      await use(context);
    } finally {
      await context.close();
      await rm(userDataDir, { recursive: true, force: true });
    }
  },
  extensionId: async ({ context }, use) => {
    let worker = context.serviceWorkers()[0];
    if (!worker) worker = await context.waitForEvent("serviceworker");
    await use(new URL(worker.url()).host);
  },
  openTarget: async ({ context }, use) => {
    await use(async (path: string) => {
      const page = await context.newPage();
      await page.goto(path);
      const workers = context.serviceWorkers();
      let worker = workers[0];
      if (!worker) worker = await context.waitForEvent("serviceworker");
      const tabId = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) throw new Error("target tab unavailable");
        return tab.id;
      });
      return { page, tabId };
    });
  }
});

export { expect };

export async function preview(page: Page, extensionId: string, tabId: number) {
  const popup = await page.context().newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.getByRole("button", { name: "Preview this form" }).click();
  await expect(popup.getByRole("status")).toHaveText("Preview ready.");
  await expect(page.locator("[data-formpilot-overlay]")).toHaveCount(1);
  await page.bringToFront();
  return popup;
}

// The extension deliberately mounts into a closed shadow root. Interact with
// the actual controls through the accessibility tree, as a keyboard user would.
export async function focusButton(page: Page, name: string) {
  await page.bringToFront();
  await page.waitForFunction(() => document.hasFocus());
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const button = nodes.find((node) => node.role?.value === "button" && node.name?.value === name);
  expect(button?.backendDOMNodeId, `Accessible button ${name}`).toBeDefined();
  await cdp.send("DOM.focus", { backendNodeId: button!.backendDOMNodeId! });
  await cdp.detach();
  return button!;
}

export async function fill(page: Page, count: number, outcome: string) {
  await focusButton(page, `Fill (${count})`);
  await page.keyboard.press("Enter");
  await expectPreviewText(page, outcome);
}

export async function expectPreviewText(page: Page, outcome: string) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await expect.poll(async () => {
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      return nodes.filter((node) => node.role?.value === "StaticText")
        .map((node) => node.name?.value).join(" ");
    }, { timeout: 25_000 }).toContain(outcome);
  } finally {
    await cdp.detach();
  }
}

export async function requestCount(popup: Page) {
  return popup.evaluate(async () => (await chrome.storage.session.getKeys())
    .filter((key) => key.startsWith("activeRequest:")).length);
}
