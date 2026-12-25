import type { Profile } from "./types";
import { decryptJson, encryptJson, type EncryptedPayload } from "./crypto";
import { parseProfile } from "./profile";
import { QA_PROFILE } from "./qaProfile";

export const PROFILE_KEY = "profile";
export const ENCRYPTED_PROFILE_KEY = "profile:encrypted";
export const CACHE_KEY_V1 = "cache:v1";
export const CACHE_KEY = "cache:v2";
export const SETTINGS_KEY = "settings:v1";
export const SESSION_PASSPHRASE_KEY = "profilePassphrase";

export interface Settings {
  encryptionEnabled: boolean;
  simulateTyping: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  encryptionEnabled: false,
  simulateTyping: false
};

export async function getLocal<T>(key: string): Promise<T | undefined> {
  const data = await chrome.storage.local.get(key);
  return data[key] as T | undefined;
}

export async function setLocal<T>(key: string, value: T): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

function readSettings(value: unknown): Settings {
  const settings = { ...DEFAULT_SETTINGS, ...(value as Partial<Settings>) };
  if (typeof settings.encryptionEnabled !== "boolean" || typeof settings.simulateTyping !== "boolean") {
    throw new Error("Invalid profile settings.");
  }
  return settings;
}

export async function getSettings(): Promise<Settings> {
  return readSettings(await getLocal(SETTINGS_KEY));
}

async function readStoredProfile() {
  const data = await chrome.storage.local.get([SETTINGS_KEY, PROFILE_KEY, ENCRYPTED_PROFILE_KEY]);
  const settings = readSettings(data[SETTINGS_KEY]);
  const plaintext = data[PROFILE_KEY];
  const encrypted = data[ENCRYPTED_PROFILE_KEY] as EncryptedPayload | undefined;
  // Earlier versions wrote settings first. Never replace the only remaining copy
  // with an empty editor if that save stopped halfway through.
  if (plaintext == null && encrypted) settings.encryptionEnabled = true;
  return { settings, plaintext, encrypted };
}

async function sessionPassphrase(): Promise<string | undefined> {
  const session = await chrome.storage.session.get(SESSION_PASSPHRASE_KEY);
  const value = session[SESSION_PASSPHRASE_KEY];
  return typeof value === "string" && value.length ? value : undefined;
}

interface ProfileDraft {
  profile: Profile;
  invalidCustom?: unknown[];
}

// Older editors accepted any JSON array for custom fields. Keep that array
// intact for repair, outside the typed profile used by the mapper.
function readDraft(input: unknown): ProfileDraft {
  try {
    return { profile: parseProfile(input) };
  } catch (error) {
    if (!input || typeof input !== "object" || !("custom" in input) || !Array.isArray(input.custom)) {
      throw error;
    }
    return { profile: parseProfile({ ...input, custom: [] }), invalidCustom: input.custom };
  }
}

async function decryptProfile(encrypted: EncryptedPayload, passphrase: string) {
  const data = await decryptJson<unknown>(encrypted, passphrase).catch(() => undefined);
  return data === undefined ? undefined : readDraft(data);
}

function readPlaintext(plaintext: unknown, interrupted: boolean) {
  if (plaintext != null) return readDraft(plaintext);
  if (!interrupted && typeof __FORMPILOT_QA_PROFILE__ !== "undefined" && __FORMPILOT_QA_PROFILE__) {
    return readDraft(QA_PROFILE);
  }
  return undefined;
}

interface ProfileSnapshot {
  profile: Profile | undefined;
  invalidCustom?: unknown[];
  settings: Settings;
  encryptedVersion?: string;
}

function changed(expected: ProfileSnapshot, current: ProfileSnapshot): boolean {
  // A passphrase change leaves the decrypted fields and settings identical.
  // Each encrypted write has its own IV, even when both tabs are unlocked.
  return expected.encryptedVersion !== current.encryptedVersion ||
    expected.settings.encryptionEnabled !== current.settings.encryptionEnabled ||
    expected.settings.simulateTyping !== current.settings.simulateTyping ||
    JSON.stringify(expected.invalidCustom) !== JSON.stringify(current.invalidCustom) ||
    JSON.stringify(expected.profile) !== JSON.stringify(current.profile);
}

export async function loadProfile(): Promise<ProfileSnapshot & { locked: boolean; interrupted: boolean }> {
  const { settings, plaintext, encrypted } = await readStoredProfile();
  if (settings.encryptionEnabled && encrypted) {
    const passphrase = await sessionPassphrase();
    const draft = passphrase ? await decryptProfile(encrypted, passphrase) : undefined;
    return { settings, ...(draft ?? { profile: undefined }), locked: !draft, interrupted: false, encryptedVersion: encrypted.iv };
  }
  const interrupted = settings.encryptionEnabled;
  const draft = readPlaintext(plaintext, interrupted);
  return { settings, ...(draft ?? { profile: undefined }), locked: false, interrupted };
}

export async function getProfile(): Promise<Profile | undefined> {
  const state = await loadProfile();
  return state.interrupted || state.invalidCustom ? undefined : state.profile;
}

// Serialise edits, credential changes and mapping writes. Chrome extension
// pages have Web Locks. The fallback also supports non-browser unit tests.
export async function withProfileLock<T>(action: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request("formpilot-profile", action) : action();
}

export function unlockProfile(passphrase: string) {
  return withProfileLock(async () => {
    const { settings, encrypted } = await readStoredProfile();
    if (!settings.encryptionEnabled || !encrypted) throw new Error("No encrypted profile.");
    const draft = await decryptProfile(encrypted, passphrase);
    if (!draft) throw new Error("Unable to unlock profile.");
    await chrome.storage.session.set({ [SESSION_PASSPHRASE_KEY]: passphrase });
    return { ...draft, settings, encryptedVersion: encrypted.iv };
  });
}

function clearPassphrase() {
  return chrome.storage.session.remove(SESSION_PASSPHRASE_KEY);
}

export function lockProfile(): Promise<void> {
  return withProfileLock(clearPassphrase);
}

export function saveProfile(
  profile: Profile,
  settings?: Settings,
  newPassphrase?: string,
  { expected, resetMatches }: { expected?: ProfileSnapshot; resetMatches?: boolean } = {}
): Promise<{ status: "saved" | "locked" | "session-error" | "changed"; encryptedVersion?: string }> {
  return withProfileLock(async () => {
    const next = parseProfile(profile);
    const stored = await readStoredProfile();
    const target = readSettings(settings ?? stored.settings);
    let passphrase: string | undefined;
    let current: ProfileDraft | undefined;
    if (stored.settings.encryptionEnabled && stored.encrypted) {
      passphrase = await sessionPassphrase();
      current = passphrase ? await decryptProfile(stored.encrypted, passphrase) : undefined;
      if (!current) throw new Error("Unlock the profile before saving.");
    } else {
      current = readPlaintext(stored.plaintext, stored.settings.encryptionEnabled);
    }
    if (current?.invalidCustom && !expected) return { status: "changed" };
    if (expected && changed(expected, {
      ...(current ?? { profile: undefined }),
      settings: stored.settings,
      ...(stored.settings.encryptionEnabled && stored.encrypted && { encryptedVersion: stored.encrypted.iv })
    })) return { status: "changed" };

    if (newPassphrase) passphrase = newPassphrase;
    if (target.encryptionEnabled && !passphrase?.trim()) {
      throw new Error("Enter a passphrase to encrypt the profile.");
    }
    const encrypted = target.encryptionEnabled ? await encryptJson(next, passphrase!) : null;
    // An imported profile can assign existing keys to a different person's
    // details. Clear those matches in the same write as the replacement.
    // Failed cleanup can leave null keys, never the previous records.
    await chrome.storage.local.set({
      [SETTINGS_KEY]: target,
      [PROFILE_KEY]: encrypted ? null : next,
      [ENCRYPTED_PROFILE_KEY]: encrypted,
      ...(resetMatches && { [CACHE_KEY]: null, [CACHE_KEY_V1]: null })
    });
    const obsolete = [encrypted ? PROFILE_KEY : ENCRYPTED_PROFILE_KEY];
    if (resetMatches) obsolete.push(CACHE_KEY, CACHE_KEY_V1);
    await chrome.storage.local.remove(obsolete).catch(() => {});
    if (encrypted) {
      try {
        await chrome.storage.session.set({ [SESSION_PASSPHRASE_KEY]: passphrase });
      } catch {
        await clearPassphrase().catch(() => {});
        return { status: "locked" };
      }
    } else {
      try {
        await clearPassphrase();
      } catch {
        return { status: "session-error" };
      }
    }
    return { status: "saved", ...(encrypted && { encryptedVersion: encrypted.iv }) };
  });
}

export function deleteProfile(expected: ProfileSnapshot): Promise<"deleted" | "changed"> {
  return withProfileLock(async () => {
    if (changed(expected, await loadProfile())) return "changed";
    await clearPassphrase();
    await chrome.storage.local.remove([
      PROFILE_KEY, ENCRYPTED_PROFILE_KEY, SETTINGS_KEY, CACHE_KEY, CACHE_KEY_V1
    ]);
    return "deleted";
  });
}
