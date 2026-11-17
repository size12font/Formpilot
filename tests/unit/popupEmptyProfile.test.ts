import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Popup } from "@/popup/Popup";
import { getProfile } from "@/shared/storage";

vi.mock("@/shared/storage", () => ({ getProfile: vi.fn() }));

afterEach(() => { render(null, document.body); });

it.each([undefined, {
  version: 1 as const, identity: { givenName: "", familyName: "" },
  contact: { emails: [], phones: [] }, addresses: [], custom: []
}])("opens settings for an absent or empty profile", async (profile) => {
  vi.mocked(getProfile).mockResolvedValue(profile);
  const create = vi.fn(async () => undefined);
  const getURL = vi.fn((path: string) => `chrome-extension://test${path}`);
  const sendMessage = vi.fn();
  Object.assign(chrome, { runtime: { getURL, sendMessage }, tabs: { create } });
  await act(async () => { render(h(Popup, {}), document.body); });
  const button = document.querySelector<HTMLButtonElement>("button.primary")!;
  expect(button.disabled).toBe(false);
  await act(async () => { button.click(); });
  expect(create).toHaveBeenCalledWith({ url: "chrome-extension://test/options.html" });
  expect(sendMessage).not.toHaveBeenCalled();
  expect(document.querySelector("p")?.textContent).toBe("Add profile first.");
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    expect(button.disabled).toBe(false);
  });
});
