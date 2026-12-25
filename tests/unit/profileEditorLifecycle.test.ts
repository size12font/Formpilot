import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfileEditor } from "@/options/ProfileEditor";
import { cloneEmptyProfile } from "@/shared/profile";
import {
  DEFAULT_SETTINGS,
  loadProfile,
  PROFILE_KEY,
  saveProfile,
  SESSION_PASSPHRASE_KEY
} from "@/shared/storage";

vi.mock("@/shared/storage", async (original) => ({
  ...await original<typeof import("@/shared/storage")>(),
  loadProfile: vi.fn(),
  saveProfile: vi.fn()
}));

type Snapshot = Awaited<ReturnType<typeof loadProfile>>;
type Change = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
const listeners = new Set<Change>();

function snapshot(encrypted: boolean, name?: string): Snapshot {
  const profile = cloneEmptyProfile();
  profile.identity.givenName = name ?? "";
  return {
    settings: { ...DEFAULT_SETTINGS, encryptionEnabled: encrypted },
    profile: name ? profile : undefined,
    locked: encrypted && !name,
    interrupted: false
  };
}

function mount() {
  return act(async () => { render(h(ProfileEditor, {}), document.body); });
}

function changed(area: string, key: string) {
  return act(async () => {
    listeners.forEach((handler) => handler({ [key]: { oldValue: "removed" } }, area));
  });
}

beforeEach(() => {
  Object.assign(chrome.storage, {
    onChanged: {
      addListener: (handler: Change) => listeners.add(handler),
      removeListener: (handler: Change) => listeners.delete(handler)
    }
  });
});

afterEach(() => {
  render(null, document.body);
  listeners.clear();
  vi.mocked(loadProfile).mockReset();
  vi.mocked(saveProfile).mockReset();
});

it("discards a late decrypted response when another tab locks during startup", async () => {
  const pending = Promise.withResolvers<Snapshot>();
  vi.mocked(loadProfile).mockReturnValueOnce(pending.promise).mockResolvedValue(snapshot(true));
  await mount();
  await changed("session", SESSION_PASSPHRASE_KEY);
  await act(async () => { pending.resolve(snapshot(true, "Avery")); });
  expect(document.querySelector('input[type="password"]')).not.toBeNull();
  expect(document.querySelector("fieldset")).toBeNull();
});

it("clears a plaintext draft when another editor deletes the profile", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(snapshot(false, "Avery")).mockResolvedValue(snapshot(false));
  await mount();
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Avery"));
  await changed("local", PROFILE_KEY);
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>("fieldset input")?.value).toBe(""));
  expect(document.body.textContent).not.toContain("Delete profile");
});

it("hides decrypted details when another tab locks while Save is queued", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(snapshot(true, "Avery")).mockResolvedValue(snapshot(true));
  const save = Promise.withResolvers<Awaited<ReturnType<typeof saveProfile>>>();
  vi.mocked(saveProfile).mockReturnValue(save.promise);
  await mount();
  await vi.waitFor(() => expect(document.querySelector("fieldset")).not.toBeNull());
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true })); });
  expect(saveProfile).toHaveBeenCalledOnce();
  await changed("session", SESSION_PASSPHRASE_KEY);
  await act(async () => { save.reject(new Error("Locked")); });
  expect(document.querySelector("fieldset")).toBeNull();
  expect(document.body.textContent).not.toContain("Export JSON");
  expect(document.body.textContent).toContain("Unlock your profile");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("ignores a late successful save result after a deletion", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(snapshot(false, "Avery")).mockResolvedValue(snapshot(false));
  const save = Promise.withResolvers<Awaited<ReturnType<typeof saveProfile>>>();
  vi.mocked(saveProfile).mockReturnValue(save.promise);
  await mount();
  await vi.waitFor(() => expect(document.querySelector("fieldset")).not.toBeNull());
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true })); });
  await changed("local", PROFILE_KEY);
  await act(async () => { save.resolve({ status: "saved" }); });
  expect(document.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("");
  expect(document.body.textContent).not.toContain("Saved.");
});

it("drops an unfinished import when another tab locks the profile", async () => {
  vi.mocked(loadProfile).mockResolvedValueOnce(snapshot(true, "Avery")).mockResolvedValue(snapshot(true));
  await mount();
  await vi.waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull());
  const pending = Promise.withResolvers<string>();
  const file = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(file, "files", { value: [{ text: () => pending.promise }] });
  await act(async () => { file.dispatchEvent(new Event("change", { bubbles: true })); });
  await changed("session", SESSION_PASSPHRASE_KEY);
  await act(async () => { pending.resolve(JSON.stringify(snapshot(false, "Taylor").profile)); });
  expect(document.querySelector("fieldset")).toBeNull();
  expect(document.body.textContent).not.toContain("Imported");
});
