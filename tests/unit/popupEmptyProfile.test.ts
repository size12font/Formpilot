import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Popup } from "@/popup/Popup";
import { loadProfile } from "@/shared/storage";
import { cloneEmptyProfile } from "@/shared/profile";
import { QA_PROFILE } from "@/shared/qaProfile";

vi.mock("@/shared/storage", () => ({ loadProfile: vi.fn() }));

const create = vi.fn();
const sendMessage = vi.fn();
const empty = {
  settings: { encryptionEnabled: false, simulateTyping: false },
  profile: undefined, locked: false, interrupted: false
};

beforeEach(() => {
  const getURL = (path: string) => `chrome-extension://test${path}`;
  Object.assign(chrome, { runtime: { getURL, sendMessage }, tabs: { create } });
});
afterEach(() => {
  render(null, document.body);
  vi.clearAllMocks();
});

async function mount() {
  await act(async () => { render(h(Popup, {}), document.body); });
  const button = document.querySelector<HTMLButtonElement>("button.primary")!;
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    expect(button.disabled).toBe(false);
  });
  return button;
}

it.each([
  [empty, "Create profile"],
  [{ ...empty, profile: cloneEmptyProfile() }, "Create profile"],
  [{ ...empty, locked: true }, "Unlock profile"],
  [{ ...empty, interrupted: true }, "Review profile"]
] as const)("routes setup and recovery to settings without reading the page", async (state, action) => {
  vi.mocked(loadProfile).mockResolvedValue(state);
  const button = await mount();
  expect(button.textContent).toBe(action);
  await act(async () => { button.click(); });
  expect(create).toHaveBeenCalledWith({ url: "chrome-extension://test/options.html" });
  expect(sendMessage).not.toHaveBeenCalled();
});

it("offers recovery when storage is unavailable", async () => {
  vi.mocked(loadProfile).mockRejectedValueOnce(new Error("storage unavailable"));
  expect((await mount()).textContent).toBe("Open settings");
  expect(document.querySelector('[role="status"]')?.textContent).toMatch(/Could not read/);
});

it("routes a malformed legacy profile to repair and keeps the page untouched", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce({ ...empty, profile: QA_PROFILE, invalidCustom: [null] });
  const button = await mount();
  expect(button.textContent).toBe("Review profile");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("custom fields");
  expect(document.querySelector("main")?.dataset.profileFields).toBe("0");
  await act(async () => { button.click(); });
  expect(create).toHaveBeenCalledWith({ url: "chrome-extension://test/options.html" });
  expect(sendMessage).not.toHaveBeenCalled();
});

it("clears stale success state and re-enables preview after a disconnected port", async () => {
  vi.mocked(loadProfile).mockResolvedValue({ ...empty, profile: QA_PROFILE });
  sendMessage.mockResolvedValueOnce({ ok: true, message: "Preview ready.", requestId: "first" })
    .mockRejectedValueOnce(new Error("no connection"));
  const button = await mount();
  await act(async () => { button.click(); });
  await vi.waitFor(() => expect(document.querySelector("main")?.dataset.requestId).toBe("first"));
  await act(async () => { button.click(); });
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  expect(document.querySelector("main")?.dataset.requestId).toBe("");
  expect(document.querySelector('[role="status"]')?.textContent).toMatch(/Reload/);
});

it.each([
  [{ skippedPrefilled: 2 }, "already have values"],
  [{ skippedPrefilled: 1, skippedSensitive: 1 }, "No eligible fields"],
  [{ lowConfidence: 1, skippedSensitive: 1 }, "Choose a profile field"]
])("explains what to do when no fields are ready", async (counts, hint) => {
  vi.mocked(loadProfile).mockResolvedValue({ ...empty, profile: QA_PROFILE });
  sendMessage.mockResolvedValueOnce({
    ok: true, message: "Preview ready.",
    diagnostics: { ready: 0, extractedFields: 2, ...counts }
  });
  const button = await mount();
  await act(async () => { button.click(); });
  await vi.waitFor(() => expect(document.querySelector(".hint")?.textContent).toContain(hint));
});
