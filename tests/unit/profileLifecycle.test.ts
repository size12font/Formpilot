import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileEditor } from "@/options/ProfileEditor";
import { encryptJson } from "@/shared/crypto";
import { cloneEmptyProfile, flattenProfile, parseProfile } from "@/shared/profile";
import { QA_PROFILE } from "@/shared/qaProfile";
import {
  CACHE_KEY, CACHE_KEY_V1, DEFAULT_SETTINGS, ENCRYPTED_PROFILE_KEY, PROFILE_KEY,
  SESSION_PASSPHRASE_KEY, SETTINGS_KEY, deleteProfile, getProfile, loadProfile,
  lockProfile, saveProfile, unlockProfile
} from "@/shared/storage";

function storageArea() {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: vi.fn(async (key: string | string[]) => Object.fromEntries(
      [key].flat().filter((name) => name in data).map((name) => [name, data[name]])
    )),
    set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(data, entries); }),
    remove: vi.fn(async (key: string | string[]) => {
      for (const name of [key].flat()) delete data[name];
    })
  };
}

let local: ReturnType<typeof storageArea>;
let session: ReturnType<typeof storageArea>;
const encrypted = { ...DEFAULT_SETTINGS, encryptionEnabled: true };
const passphrase = "synthetic test only";

beforeEach(() => {
  local = storageArea();
  session = storageArea();
  vi.stubGlobal("chrome", {
    storage: { local, session, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } }
  });
});

afterEach(() => {
  render(null, document.body);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("profile data", () => {
  it("never proposes a default country or a phone code without a phone number", () => {
    const profile = cloneEmptyProfile();
    expect(flattenProfile(profile)).toEqual([]);
    const phone = profile.contact.phones[0]!;
    phone.countryCode = "+1";
    phone.number = "  ";
    expect(flattenProfile(profile)).toEqual([]);
    phone.number = "+12025550147";
    expect(flattenProfile(profile).map(({ value }) => value)).toEqual(["+12025550147", "+1"]);
    phone.countryCode = "+351";
    expect(flattenProfile(profile).map(({ value }) => value)).toEqual(["+12025550147"]);
  });

  it("rejects incomplete imports, unexpected versions, malformed fields and ambiguous custom keys", () => {
    for (const change of [
      { identity: null }, { version: 2 }, { addresses: [{}] }, { contact: { emails: [null] } },
      { custom: [{ key: " ", label: "Team", value: "Test" }] },
      { custom: [...QA_PROFILE.custom, ...QA_PROFILE.custom] }
    ]) {
      expect(() => parseProfile({ ...QA_PROFILE, ...change })).toThrow("Invalid FormPilot profile");
    }
  });
});

describe("profile lifecycle", () => {
  it("encrypts, locks, verifies the passphrase, and returns to plaintext without stale copies", async () => {
    await saveProfile(QA_PROFILE);
    expect(await getProfile()).toEqual(QA_PROFILE);
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    expect(local.data[PROFILE_KEY]).toBeUndefined();
    expect(local.data[ENCRYPTED_PROFILE_KEY]).toHaveProperty("v", 1);
    expect(JSON.stringify(local.data)).not.toContain(QA_PROFILE.identity.givenName);
    expect(JSON.stringify(local.data)).not.toContain(passphrase);
    expect(await getProfile()).toEqual(QA_PROFILE);
    await lockProfile();
    vi.stubGlobal("__FORMPILOT_QA_PROFILE__", true);
    expect(await getProfile()).toBeUndefined();
    await expect(unlockProfile("incorrect")).rejects.toThrow("unlock");
    expect(session.data[SESSION_PASSPHRASE_KEY]).toBeUndefined();
    await expect(saveProfile(cloneEmptyProfile(), DEFAULT_SETTINGS)).rejects.toThrow("Unlock");
    await expect(saveProfile(cloneEmptyProfile(), encrypted, "other")).rejects.toThrow("Unlock");
    expect((await unlockProfile(passphrase)).profile).toEqual(QA_PROFILE);
    await saveProfile(QA_PROFILE, DEFAULT_SETTINGS);
    expect(local.data[PROFILE_KEY]).toEqual(QA_PROFILE);
    expect(local.data[ENCRYPTED_PROFILE_KEY]).toBeUndefined();
    expect(session.data[SESSION_PASSPHRASE_KEY]).toBeUndefined();
  });

  it("does not switch settings or replace the old profile on an unsuccessful save", async () => {
    await saveProfile(QA_PROFILE);
    await expect(saveProfile(QA_PROFILE, encrypted, " ")).rejects.toThrow("passphrase");
    local.set.mockRejectedValueOnce(new Error("quota"));
    await expect(saveProfile(cloneEmptyProfile(), encrypted, passphrase)).rejects.toThrow("quota");
    expect(await getProfile()).toEqual(QA_PROFILE);
    expect(local.data[SETTINGS_KEY]).toEqual(DEFAULT_SETTINGS);
    expect(session.set).not.toHaveBeenCalled();
  });

  it("keeps stale session credentials from replacing an encrypted profile", async () => {
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    session.data[SESSION_PASSPHRASE_KEY] = "outdated";
    expect(await loadProfile()).toMatchObject({ locked: true, profile: undefined });
    await expect(saveProfile(cloneEmptyProfile(), DEFAULT_SETTINGS)).rejects.toThrow("Unlock");
    expect((await unlockProfile(passphrase)).profile).toEqual(QA_PROFILE);
  });

  it("preserves interrupted legacy saves for recovery in settings only", async () => {
    local.data[PROFILE_KEY] = QA_PROFILE;
    local.data[SETTINGS_KEY] = encrypted;
    expect(await getProfile()).toBeUndefined();
    expect(await loadProfile()).toMatchObject({ profile: QA_PROFILE, interrupted: true });
    expect(local.set).not.toHaveBeenCalled();
  });

  it("preserves concurrent edits and refuses an obsolete tab's encryption downgrade", async () => {
    await saveProfile(QA_PROFILE);
    const original = await loadProfile();
    const updated = { ...QA_PROFILE, work: { company: "Updated" } };
    await saveProfile(updated);
    expect((await saveProfile(QA_PROFILE, DEFAULT_SETTINGS, "", { expected: original })).status).toBe("changed");
    expect(await getProfile()).toEqual(updated);
    const beforeEncryption = await loadProfile();
    await saveProfile(updated, encrypted, passphrase);
    expect((await saveProfile(updated, DEFAULT_SETTINGS, "", { expected: beforeEncryption })).status).toBe("changed");
    expect(local.data[PROFILE_KEY]).toBeUndefined();
  });

  it("rejects stale deletion and encryption changes after a passphrase-only update", async () => {
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    const stale = await loadProfile();
    await saveProfile(QA_PROFILE, encrypted, "replacement synthetic phrase");
    const current = local.data[ENCRYPTED_PROFILE_KEY];
    expect(await deleteProfile(stale)).toBe("changed");
    expect((await saveProfile(QA_PROFILE, DEFAULT_SETTINGS, "", { expected: stale })).status).toBe("changed");
    expect(local.data[ENCRYPTED_PROFILE_KEY]).toEqual(current);
    expect(local.data[PROFILE_KEY]).toBeUndefined();
  });

  it("can unlock large encrypted imports even if cleanup or session storage failed", async () => {
    const large = { ...QA_PROFILE, custom: [{ key: "bio", label: "Bio", value: "é".repeat(90000) }] };
    await saveProfile(QA_PROFILE);
    local.remove.mockRejectedValueOnce(new Error("interrupted cleanup"));
    session.set.mockRejectedValueOnce(new Error("session unavailable"));
    expect((await saveProfile(large, encrypted, passphrase)).status).toBe("locked");
    expect(local.data[PROFILE_KEY]).toBeNull();
    expect(await getProfile()).toBeUndefined();
    expect((await unlockProfile(passphrase)).profile).toEqual(large);
  });

  it("removes the old passphrase if the session cannot store its replacement", async () => {
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    session.set.mockRejectedValueOnce(new Error("quota"));
    expect((await saveProfile(QA_PROFILE, encrypted, "another synthetic test")).status).toBe("locked");
    expect(session.data[SESSION_PASSPHRASE_KEY]).toBeUndefined();
    expect(await getProfile()).toBeUndefined();
    expect((await unlockProfile("another synthetic test")).profile).toEqual(QA_PROFILE);
  });

  it("removes local personal data and mappings without clearing unrelated keys", async () => {
    Object.assign(local.data, { [CACHE_KEY]: {}, [CACHE_KEY_V1]: {}, unrelated: 1 });
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    await deleteProfile(await loadProfile());
    expect(local.data).toEqual({ unrelated: 1 });
    expect(session.data).toEqual({});
  });

  it("removes old mappings in the same local write even if import cleanup fails", async () => {
    await saveProfile(QA_PROFILE);
    local.data[CACHE_KEY] = [{ profileKey: "contact.emails[0].value" }];
    local.remove.mockRejectedValueOnce(new Error("interrupted cleanup"));
    const result = await saveProfile(cloneEmptyProfile(), DEFAULT_SETTINGS, "", { resetMatches: true });
    expect(result.status).toBe("saved");
    expect(local.data[CACHE_KEY]).toBeNull();
    expect(local.data[CACHE_KEY_V1]).toBeNull();
    expect(await getProfile()).toEqual(cloneEmptyProfile());
  });

  it("protects another tab's edits from a stale delete, including while locked", async () => {
    await saveProfile(QA_PROFILE);
    const before = await loadProfile();
    await saveProfile({ ...QA_PROFILE, work: { company: "New" } });
    expect(await deleteProfile(before)).toBe("changed");
    expect((await getProfile())?.work?.company).toBe("New");
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    await lockProfile();
    const locked = await loadProfile();
    await unlockProfile(passphrase);
    await saveProfile({ ...QA_PROFILE, work: { company: "New" } }, encrypted);
    await lockProfile();
    expect(await deleteProfile(locked)).toBe("changed");
    expect(local.data[ENCRYPTED_PROFILE_KEY]).toBeDefined();
    expect(await deleteProfile(await loadProfile())).toBe("deleted");
    expect(local.data).toEqual({});
  });
});

function field(label: string, scope: ParentNode = document) {
  const match = [...scope.querySelectorAll("label")].find((el) => el.textContent?.trim() === label);
  if (!match?.control) throw new Error(`Missing field ${label}`);
  return match.control as HTMLInputElement;
}

function enter(label: string, value: string, scope: ParentNode = document) {
  act(() => {
    const input = field(label, scope);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function openEditor() {
  await act(async () => { render(h(ProfileEditor, {}), document.body); });
  await vi.waitFor(() => expect(document.querySelector("h1")).not.toBeNull());
}

async function importProfile(input: unknown) {
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [new File([JSON.stringify(input)], "profile.json", { type: "application/json" })]
  });
  await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(document.querySelector("fieldset")?.disabled).toBe(false));
}

async function submit() {
  await act(async () => {
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await vi.waitFor(() => expect(document.querySelector("fieldset")?.disabled).toBe(false));
}

describe("profile editor", () => {
  it("keeps a legacy custom array available for repair without silently dropping malformed entries", async () => {
    const legacy = { ...QA_PROFILE, custom: [...QA_PROFILE.custom, null] };
    local.data[PROFILE_KEY] = legacy;
    expect(() => parseProfile(legacy)).toThrow("Invalid FormPilot profile");
    expect(await getProfile()).toBeUndefined();
    await openEditor();
    const custom = field("Custom fields (JSON)");
    expect(custom.closest("details")?.open).toBe(true);
    expect(JSON.parse(custom.value)).toEqual(legacy.custom);
    expect(field("Given name").value).toBe("Avery");
    await submit();
    expect(document.activeElement).toBe(custom);
    expect(local.set).not.toHaveBeenCalled();
    expect((await saveProfile(QA_PROFILE)).status).toBe("changed");
    expect(local.data[PROFILE_KEY]).toEqual(legacy);
    enter("Custom fields (JSON)", JSON.stringify(QA_PROFILE.custom));
    await submit();
    expect(await getProfile()).toEqual(QA_PROFILE);
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Saved.");
  });

  it("allows an unlocked legacy profile to be repaired without turning off encryption", async () => {
    const legacy = { ...QA_PROFILE, custom: [{ key: "team", value: "Example" }] };
    local.data[SETTINGS_KEY] = encrypted;
    local.data[ENCRYPTED_PROFILE_KEY] = await encryptJson(legacy, passphrase);
    await openEditor();
    expect(document.querySelector("textarea")).toBeNull();
    enter("Passphrase", passphrase);
    await submit();
    expect(JSON.parse(field("Custom fields (JSON)").value)).toEqual(legacy.custom);
    expect(await getProfile()).toBeUndefined();
    expect(local.set).not.toHaveBeenCalled();
    const repaired = [{ ...legacy.custom[0], label: "Team" }];
    enter("Custom fields (JSON)", JSON.stringify(repaired));
    await submit();
    expect(local.data[PROFILE_KEY]).toBeUndefined();
    await lockProfile();
    expect((await unlockProfile(passphrase)).profile).toEqual({ ...legacy, custom: repaired });
  });

  it("guards against stale repairs and still rejects unrelated schema errors", async () => {
    local.data[PROFILE_KEY] = { ...QA_PROFILE, custom: [null] };
    const expected = await loadProfile();
    local.data[PROFILE_KEY] = { ...QA_PROFILE, custom: [false] };
    expect((await saveProfile(QA_PROFILE, DEFAULT_SETTINGS, "", { expected })).status).toBe("changed");
    expect(await deleteProfile(expected)).toBe("changed");
    expect(local.set).not.toHaveBeenCalled();
    local.data[PROFILE_KEY] = { ...QA_PROFILE, identity: null, custom: [false] };
    await expect(loadProfile()).rejects.toThrow("Invalid FormPilot profile");
  });

  it("keeps first use short and reveals invalid custom fields for keyboard correction", async () => {
    await openEditor();
    expect(field("Given name").closest("details")).toBeNull();
    expect(field("Email").closest("details")).toBeNull();
    expect(document.querySelector("select")).toBeNull();
    expect(field("Passport number").closest("details")?.open).toBe(false);
    const address = field("City").closest("details")!;
    expect(address.open).toBe(false);
    address.open = true;
    enter("City", "Lisbon");
    enter("City", "");
    expect(address.open).toBe(true);
    const custom = field("Custom fields (JSON)").closest("details")!;
    custom.open = true;
    enter("Custom fields (JSON)", "invalid JSON");
    custom.open = false;
    await submit();
    expect(custom.open).toBe(true);
    expect(document.activeElement).toBe(field("Custom fields (JSON)"));
    expect(local.set).not.toHaveBeenCalled();
  });

  it("lets people inspect and correct every imported contact and address before saving", async () => {
    await openEditor();
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "other", value: "second@example.com" });
    profile.contact.phones.push({ label: "other", countryCode: "+1", number: "2025550197" });
    profile.addresses.push({ ...profile.addresses[0]!, label: "other", city: "Other", country: "United States" });
    await importProfile(profile);
    expect(field("Passport number").closest("details")?.open).toBe(true);
    expect(field("Email 2 (other)").value).toBe("second@example.com");
    expect(field("Phone number 2 (other)").value).toBe("2025550197");
    const address = [...document.querySelectorAll("details")].find((el) =>
      el.querySelector("summary")?.textContent === "Address 2 (other)"
    );
    expect(address?.open).toBe(true);
    expect(field("City", address).value).toBe("Other");
    enter("Email 2 (other)", "updated@example.com");
    enter("Phone number 2 (other)", "2025550198");
    enter("City", "Updated City", address);
    expect(document.querySelector("form")?.checkValidity()).toBe(true);
    await submit();
    profile.contact.emails[1]!.value = "updated@example.com";
    profile.contact.phones[1]!.number = "2025550198";
    profile.addresses[1]!.city = "Updated City";
    expect(await getProfile()).toEqual(profile);
  });

  it("uses the editor's record numbers in the preview when imported labels repeat", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "primary", value: "other@example.invalid" });
    profile.contact.phones.push({ label: "mobile", countryCode: "+1", number: "2025550197" });
    profile.addresses.push({ ...profile.addresses[0]!, city: "Other" });
    await openEditor();
    await importProfile(profile);
    const labels = new Map(flattenProfile(profile).map(({ key, label }) => [key, label]));
    for (const index of [0, 1]) {
      const email = labels.get(`contact.emails[${index}].value`)!;
      const phone = labels.get(`contact.phones[${index}].number`)!;
      expect(field(email).value).toBe(profile.contact.emails[index]!.value);
      expect(field(phone).value).toBe(profile.contact.phones[index]!.number);
      expect(labels.get(`addresses[${index}].city`)).toBe(`Address ${index + 1} (home) city`);
    }
  });

  it("shows the actual defaults, resolves conflicts and keeps saved record numbers stable", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "work", value: "second@example.invalid", primary: true });
    profile.contact.phones[0]!.primary = false;
    profile.contact.phones.push({ label: "mobile", countryCode: "+1", number: "2025550197" });
    profile.addresses[0]!.primary = false;
    profile.addresses.push({ ...profile.addresses[0]!, city: "Elsewhere", primary: true });
    await saveProfile(profile);
    const matches = [{ profileKey: "contact.emails[0].value" }];
    local.data[CACHE_KEY] = matches;
    await openEditor();

    expect(field("Primary email").value).toBe("");
    expect(field("Primary phone").value).toBe("0");
    expect(field("Primary address").value).toBe("1");
    expect(field("Primary phone").textContent).toContain("2 (mobile)");
    enter("Primary email", "1");
    enter("Primary phone", "1");
    enter("Primary address", "0");
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Unsaved");
    expect(await getProfile()).toEqual(profile);
    await submit();

    const saved = (await getProfile())!;
    expect(saved.contact.emails.map((item) => item.primary)).toEqual([false, true]);
    expect(saved.contact.phones.map((item) => item.primary)).toEqual([false, true]);
    expect(saved.addresses.map((item) => item.primary)).toEqual([true, false]);
    expect(flattenProfile(saved)).toEqual(flattenProfile(profile));
    expect(local.data[CACHE_KEY]).toBe(matches);
  });

  it("forgets the previous profile's saved matches only when the import is committed", async () => {
    const matches = [{ profileKey: "contact.emails[0].value" }];
    await saveProfile(QA_PROFILE);
    local.data[CACHE_KEY] = matches;
    local.data[CACHE_KEY_V1] = matches;
    await openEditor();
    enter("Given name", "Edit");
    await submit();
    expect(local.data[CACHE_KEY]).toBe(matches);

    const replacement = cloneEmptyProfile();
    replacement.contact.emails[0]!.value = "other@example.invalid";
    await importProfile(replacement);
    expect(document.body.textContent).toContain("clears saved matches");
    expect(local.data[CACHE_KEY]).toBe(matches);
    local.set.mockRejectedValueOnce(new Error("quota"));
    await submit();
    expect(local.data[CACHE_KEY]).toBe(matches);
    expect((await getProfile())?.identity.givenName).toBe("Edit");

    enter("Given name", "Taylor");
    expect(document.body.textContent).toContain("clears saved matches");
    await submit();
    expect(document.body.textContent).not.toContain("clears saved matches");
    expect((await getProfile())?.contact.emails).toEqual(replacement.contact.emails);
    expect(local.data[CACHE_KEY]).toBeUndefined();
    expect(local.data[CACHE_KEY_V1]).toBeUndefined();
  });

  it("shows unrecognised dates for repair instead of silently offering hidden values", async () => {
    const legacy = cloneEmptyProfile();
    legacy.identity.dateOfBirth = "29/02/2000";
    legacy.documents = { passportExpiry: "2031-02-29" };
    local.data[PROFILE_KEY] = legacy;
    await openEditor();
    expect(field("Date of birth").value).toBe("29/02/2000");
    expect(field("Passport expiry").value).toBe("2031-02-29");
    expect(document.querySelector("form")?.checkValidity()).toBe(false);
    expect(flattenProfile(legacy)).toEqual([]);
    enter("Date of birth", "2000-02-29");
    enter("Passport expiry", "");
    expect(field("Date of birth").type).toBe("date");
    expect(document.querySelector("form")?.checkValidity()).toBe(true);
    await submit();
    expect(flattenProfile((await getProfile())!).map(({ value }) => value)).toEqual(["2000-02-29"]);
  });

  it("shows the reason a deletion stopped and keeps the stale draft available", async () => {
    await saveProfile(QA_PROFILE);
    await openEditor();
    enter("Given name", "Draft");
    await saveProfile({ ...QA_PROFILE, work: { company: "Updated" } });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(async () => { document.querySelector<HTMLButtonElement>(".danger")!.click(); });
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("before deleting"));
    expect((await getProfile())?.work?.company).toBe("Updated");
    expect(field("Given name").value).toBe("Draft");
  });

  it("preserves imported secondary contacts and addresses on edit and save", async () => {
    await openEditor();
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "extra", value: "other@example.com" });
    profile.contact.phones.push({ label: "extra", number: "2025550198", countryCode: "+1" });
    profile.addresses.push({ ...profile.addresses[0]!, label: "extra", city: "Other" });
    await importProfile(profile);
    expect(field("Given name").value).toBe("Avery");
    enter("Email 1 (primary)", "new@example.com");
    enter("Phone number 1 (mobile)", "2025550197");
    enter("City", "New City");
    await submit();
    profile.contact.emails[0]!.value = "new@example.com";
    profile.contact.phones[0]!.number = "2025550197";
    profile.addresses[0]!.city = "New City";
    expect(await getProfile()).toEqual(profile);
  });

  it("creates entries for empty arrays and leaves drafts untouched on bad imports", async () => {
    const empty = { ...cloneEmptyProfile(), contact: { emails: [], phones: [] }, addresses: [] };
    await saveProfile(empty);
    await openEditor();
    enter("Email", "draft@example.com");
    enter("Phone number", "2025550197");
    enter("City", "New City");
    await importProfile({ version: 2 });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Import failed");
    expect(field("Email").value).toBe("draft@example.com");
    expect(await getProfile()).toEqual(empty);
    enter("Custom fields (JSON)", "[null]");
    await submit();
    expect(document.activeElement).toBe(field("Custom fields (JSON)"));
    expect(await getProfile()).toEqual(empty);
    enter("Custom fields (JSON)", "[]");
    await submit();
    expect(await getProfile()).toMatchObject({
      contact: { emails: [{ value: "draft@example.com" }], phones: [{ number: "2025550197" }] },
      addresses: [{ city: "New City" }]
    });
  });

  it("shows a retry action instead of opening a blank editor on a storage read error", async () => {
    local.get.mockRejectedValueOnce(new Error("unavailable"));
    await openEditor();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not read");
    expect(document.querySelector("form")).toBeNull();
  });

  it("keeps encrypted details and Save out of the DOM while locked", async () => {
    await saveProfile(QA_PROFILE, encrypted, passphrase);
    await lockProfile();
    await openEditor();
    expect(field("Passphrase").type).toBe("password");
    expect(document.querySelector("button")?.textContent).toBe("Unlock profile");
    expect(document.querySelector('input[type="email"]')).toBeNull();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => { document.querySelector<HTMLButtonElement>("details .danger")!.click(); });
    expect(confirm).toHaveBeenCalledOnce();
    expect((await unlockProfile(passphrase)).profile).toEqual(QA_PROFILE);
  });
});
