import type { Profile } from "./types";
import { decryptJson, encryptJson, type EncryptedPayload } from "./crypto";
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

export async function getProfile(): Promise<Profile | undefined> {
  const settings = await getSettings();
  if (!settings.encryptionEnabled) {
    return (await getLocal<Profile>(PROFILE_KEY)) ?? qaProfileFallback();
  }

  const encrypted = await getLocal<EncryptedPayload>(ENCRYPTED_PROFILE_KEY);
  if (!encrypted) return qaProfileFallback();
  const session = await chrome.storage.session.get(SESSION_PASSPHRASE_KEY);
  const passphrase = session[SESSION_PASSPHRASE_KEY];
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    return qaProfileFallback();
  }
  try {
    return decryptJson<Profile>(encrypted, passphrase);
  } catch {
    return qaProfileFallback();
  }
}

function qaProfileFallback(): Profile | undefined {
  return typeof __FORMPILOT_QA_PROFILE__ !== "undefined" && __FORMPILOT_QA_PROFILE__
    ? QA_PROFILE
    : undefined;
}

export async function saveProfile(
  profile: Profile,
  nextSettings?: Settings,
  newPassphrase?: string
): Promise<void> {
  const currentSettings = await getSettings();
  const settings = nextSettings ?? currentSettings;

  if (settings.encryptionEnabled) {
    const session = await chrome.storage.session.get(SESSION_PASSPHRASE_KEY);
    const storedPassphrase = session[SESSION_PASSPHRASE_KEY];
    const passphrase = newPassphrase || storedPassphrase;
    if (typeof passphrase !== "string" || passphrase.length === 0) {
      throw new Error("Profile encryption needs passphrase.");
    }

    const encrypted = await encryptJson(profile, passphrase);
    await setLocal(ENCRYPTED_PROFILE_KEY, encrypted);
    await decryptJson<Profile>(await requiredEncryptedProfile(), passphrase);
    await saveSettings(settings);
    await chrome.storage.session.set({ [SESSION_PASSPHRASE_KEY]: passphrase });
    await chrome.storage.local.remove(PROFILE_KEY);
    return;
  }

  await setLocal(PROFILE_KEY, profile);
  if (!(await getLocal<Profile>(PROFILE_KEY))) throw new Error("Profile write failed.");
  await saveSettings(settings);
  await chrome.storage.local.remove(ENCRYPTED_PROFILE_KEY);
  await chrome.storage.session.remove(SESSION_PASSPHRASE_KEY);
}

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await getLocal<Partial<Settings>>(SETTINGS_KEY)) };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await setLocal(SETTINGS_KEY, settings);
}

export type UnlockResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: "missing-encrypted-profile" | "invalid-passphrase" };

async function requiredEncryptedProfile(): Promise<EncryptedPayload> {
  const encrypted = await getLocal<EncryptedPayload>(ENCRYPTED_PROFILE_KEY);
  if (!encrypted) throw new Error("Encrypted profile missing.");
  return encrypted;
}

export async function unlockProfile(passphrase: string): Promise<UnlockResult> {
  const encrypted = await getLocal<EncryptedPayload>(ENCRYPTED_PROFILE_KEY);
  if (!encrypted) return { ok: false, reason: "missing-encrypted-profile" };
  try {
    const profile = await decryptJson<Profile>(encrypted, passphrase);
    await chrome.storage.session.set({ [SESSION_PASSPHRASE_KEY]: passphrase });
    return { ok: true, profile };
  } catch {
    return { ok: false, reason: "invalid-passphrase" };
  }
}
