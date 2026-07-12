import { beforeEach, describe, expect, it, vi } from "vitest";
import { cloneEmptyProfile } from "@/shared/profile";
import {
  ENCRYPTED_PROFILE_KEY,
  PROFILE_KEY,
  SESSION_PASSPHRASE_KEY,
  SETTINGS_KEY,
  getProfile,
  saveProfile,
  unlockProfile
} from "@/shared/storage";

describe("encrypted profile lifecycle", () => {
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  const calls: string[] = [];
  const profile = { ...cloneEmptyProfile(), identity: { givenName: "Avery", familyName: "Stone" } };

  beforeEach(() => {
    local.clear();
    session.clear();
    calls.length = 0;
    chrome.storage.local.get = vi.fn(async (key: string) => ({ [key]: local.get(key) })) as unknown as typeof chrome.storage.local.get;
    chrome.storage.local.set = vi.fn(async (items: Record<string, unknown>) => {
      Object.entries(items).forEach(([key, value]) => local.set(key, value));
      calls.push(`local:set:${Object.keys(items)[0]}`);
    });
    chrome.storage.local.remove = vi.fn(async (key: string) => {
      local.delete(key);
      calls.push(`local:remove:${key}`);
    });
    chrome.storage.session.get = vi.fn(async (key: string) => ({ [key]: session.get(key) })) as unknown as typeof chrome.storage.session.get;
    chrome.storage.session.set = vi.fn(async (items: Record<string, unknown>) => {
      Object.entries(items).forEach(([key, value]) => session.set(key, value));
    });
    chrome.storage.session.remove = vi.fn(async (key: string) => void session.delete(key));
  });

  it("saves plaintext profile", async () => {
    await saveProfile(profile);
    expect(local.get(PROFILE_KEY)).toEqual(profile);
    expect(await getProfile()).toEqual(profile);
  });

  it("enables encryption only after encrypted destination is readable", async () => {
    await saveProfile(profile);
    calls.length = 0;
    await saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct");
    expect(local.has(PROFILE_KEY)).toBe(false);
    expect(local.has(ENCRYPTED_PROFILE_KEY)).toBe(true);
    expect(calls.indexOf(`local:set:${ENCRYPTED_PROFILE_KEY}`)).toBeLessThan(calls.indexOf(`local:set:${SETTINGS_KEY}`));
    expect(await getProfile()).toEqual(profile);
  });

  it("rejects missing and wrong passphrases without changing session", async () => {
    expect(await unlockProfile("anything")).toEqual({ ok: false, reason: "missing-encrypted-profile" });
    await saveProfile(profile);
    await saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct");
    session.clear();
    expect(await unlockProfile("wrong")).toEqual({ ok: false, reason: "invalid-passphrase" });
    expect(session.has(SESSION_PASSPHRASE_KEY)).toBe(false);
  });

  it("loads original profile after restart and verified unlock", async () => {
    await saveProfile(profile);
    await saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct");
    session.clear();
    expect(await getProfile()).toBeUndefined();
    expect(await unlockProfile("correct")).toEqual({ ok: true, profile });
    expect(await getProfile()).toEqual(profile);
  });

  it("cannot overwrite locked encrypted data with blank profile", async () => {
    await saveProfile(profile);
    await saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct");
    const encrypted = local.get(ENCRYPTED_PROFILE_KEY);
    session.clear();
    await expect(saveProfile(cloneEmptyProfile())).rejects.toThrow("Profile encryption needs passphrase.");
    expect(local.get(ENCRYPTED_PROFILE_KEY)).toEqual(encrypted);
    expect(local.has(PROFILE_KEY)).toBe(false);
  });

  it("keeps prior plaintext authoritative when enabling fails", async () => {
    await saveProfile(profile);
    const originalSet = chrome.storage.local.set;
    chrome.storage.local.set = vi.fn(async (items: Record<string, unknown>) => {
      if (SETTINGS_KEY in items) throw new Error("settings unavailable");
      await originalSet(items);
    });
    await expect(saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct")).rejects.toThrow("settings unavailable");
    expect(local.get(PROFILE_KEY)).toEqual(profile);
    expect(await getProfile()).toEqual(profile);
  });

  it("writes plaintext before switching authority and removes encrypted copy last", async () => {
    await saveProfile(profile);
    await saveProfile(profile, { encryptionEnabled: true, simulateTyping: false }, "correct");
    calls.length = 0;
    await saveProfile(profile, { encryptionEnabled: false, simulateTyping: false });
    expect(calls).toEqual([
      `local:set:${PROFILE_KEY}`,
      `local:set:${SETTINGS_KEY}`,
      `local:remove:${ENCRYPTED_PROFILE_KEY}`
    ]);
    expect(local.get(PROFILE_KEY)).toEqual(profile);
    expect(local.has(ENCRYPTED_PROFILE_KEY)).toBe(false);
  });
});
