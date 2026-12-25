import { useEffect, useId, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import {
  cloneEmptyProfile, EMPTY_PROFILE, flattenProfile, isProfileDate, parseProfile, primaryIndex, recordSuffix
} from "../shared/profile";
import {
  DEFAULT_SETTINGS,
  deleteProfile,
  ENCRYPTED_PROFILE_KEY,
  loadProfile,
  lockProfile,
  PROFILE_KEY,
  saveProfile,
  SESSION_PASSPHRASE_KEY,
  unlockProfile
} from "../shared/storage";
import type { Profile } from "../shared/types";

type ProfileState = Awaited<ReturnType<typeof loadProfile>>;

// Decide once per loaded draft. Clearing the last field in a section should
// never collapse it under the keyboard cursor.
function expandedSections(profile: Profile) {
  const { middleName, dateOfBirth, gender, nationality, placeOfBirth } = profile.identity;
  return {
    personal: [middleName, dateOfBirth, gender, nationality, placeOfBirth].some(Boolean),
    addresses: profile.addresses.map(({ street, streetNumber, line2, city, region, postalCode, country }) =>
      profile.addresses.length > 1 || [street, streetNumber, line2, city, region, postalCode, country].some(Boolean)
    ),
    documents: Object.values(profile.documents ?? {}).some(Boolean),
    work: Object.values(profile.work ?? {}).some(Boolean),
    custom: profile.custom.length > 0
  };
}

export function ProfileEditor() {
  const [mode, setMode] = useState<"loading" | "edit" | "locked" | "error">("loading");
  const [profile, setProfile] = useState(cloneEmptyProfile);
  const [expanded, setExpanded] = useState(() => expandedSections(EMPTY_PROFILE));
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [original, setOriginal] = useState<ProfileState>();
  const savedEncrypted = original?.settings.encryptionEnabled && !original.interrupted;
  const hasProfile = Boolean(original?.profile);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [customJson, setCustomJson] = useState("[]");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [imported, setImported] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const customInput = useRef<HTMLTextAreaElement>(null);
  const confirmationInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const saving = useRef(false);

  const clearPasswords = () => {
    setPassphrase("");
    setConfirmation("");
  };

  const replaceDraft = (next: Profile, source: "profile" | "import" = "profile", invalidCustom?: unknown[]) => {
    setProfile(next);
    setImported(source === "import");
    const sections = expandedSections(next);
    if (invalidCustom) sections.custom = true;
    setExpanded(sections);
    setCustomJson(JSON.stringify(invalidCustom ?? next.custom, null, 2));
    setError("");
    clearPasswords();
  };

  const reload = async (sessionEnded = false) => {
    const request = ++generation.current;
    setMode("loading");
    setOriginal(undefined);
    replaceDraft(cloneEmptyProfile());
    setBusy(false);
    setDirty(false);
    try {
      const state = await loadProfile();
      if (request !== generation.current) return;
      setSettings(state.settings);
      setOriginal(state);
      if (state.profile) replaceDraft(state.profile, "profile", state.invalidCustom);
      setStatus(state.interrupted
        ? "Encryption did not finish. Review your local profile and save it again."
        : sessionEnded && state.profile && !state.settings.encryptionEnabled
          ? "Saved on this device without encryption."
          : "");
      setMode(state.locked ? "locked" : "edit");
    } catch {
      if (request === generation.current) setMode("error");
    }
  };

  useEffect(() => {
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      // A save sets the old representation to null when encryption changes.
      // A lock or deletion from another tab must still retire a queued save.
      const removed = (key: string) => changes[key]?.oldValue != null &&
        (saving.current ? changes[key]?.newValue === undefined : changes[key]?.newValue == null);
      const locked = area === "session" && removed(SESSION_PASSPHRASE_KEY);
      const cleared = area === "local" && (removed(PROFILE_KEY) || removed(ENCRYPTED_PROFILE_KEY));
      if (locked || cleared) void reload(locked);
    };
    chrome.storage.onChanged.addListener(onChange);
    void reload();
    return () => {
      generation.current++;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const draft = (): Profile | undefined => {
    try {
      return parseProfile({ ...profile, custom: JSON.parse(customJson) });
    } catch {
      setError("Check the custom fields. Each item needs a unique key, a label and a value.");
      const section = customInput.current?.closest("details");
      if (section) section.open = true;
      customInput.current?.focus();
    }
  };

  const persist = async () => {
    if (busy || saving.current || !original) return;
    const next = draft();
    if (!next) return;
    const changingPassphrase = !savedEncrypted || passphrase !== "" || confirmation !== "";
    if (settings.encryptionEnabled && changingPassphrase && (!passphrase.trim() || passphrase !== confirmation)) {
      setError("Enter a passphrase and repeat it exactly.");
      confirmationInput.current?.focus();
      return;
    }
    const request = generation.current;
    setBusy(true);
    saving.current = true;
    setError("");
    try {
      const { status, ...revision } = await saveProfile(next, settings, passphrase, {
        expected: original, resetMatches: imported
      });
      if (request !== generation.current) return;
      if (status === "changed") {
        setError("Another tab changed your profile. Export your edits before reloading this page.");
        return;
      }
      setDirty(false);
      if (status === "locked") {
        await reload();
        setStatus("Saved. Unlock your profile to use it in this session.");
        return;
      }
      replaceDraft(next);
      setOriginal({ settings, profile: next, ...revision, locked: false, interrupted: false });
      setStatus(flattenProfile(next).length
        ? "Saved. Open FormPilot on a form to preview your details."
        : "Saved. Add at least one detail before previewing a form.");
      if (status === "session-error") {
        setError("Saved locally. Restart Chrome to clear the previous passphrase from memory.");
      }
    } catch {
      if (request === generation.current) {
        setError("Could not save. Your edits are still here. Check your browser storage and try again.");
      }
    } finally {
      saving.current = false;
      if (request === generation.current) setBusy(false);
    }
  };

  const unlock = async () => {
    const request = generation.current;
    setBusy(true);
    try {
      const unlocked = await unlockProfile(passphrase);
      if (request !== generation.current) return;
      replaceDraft(unlocked.profile, "profile", unlocked.invalidCustom);
      setSettings(unlocked.settings);
      setOriginal({ ...unlocked, locked: false, interrupted: false });
      setMode("edit");
      setStatus("Unlocked for this Chrome session.");
    } catch {
      if (request === generation.current) setError("Could not unlock this profile. Check your passphrase and try again.");
    } finally {
      setBusy(false);
    }
  };

  const lock = async () => {
    if (dirty && !window.confirm("Discard unsaved edits and lock the profile?")) return;
    setBusy(true);
    try {
      await lockProfile();
      await reload();
    } catch {
      setError("Could not lock the profile. Restart Chrome to lock it.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!original || busy) return;
    if (!window.confirm("Delete your profile, settings and saved mappings from this browser? This cannot be undone.")) return;
    setBusy(true);
    try {
      const result = await deleteProfile(original);
      if (result === "changed") {
        setError("Another tab changed your profile. Reload this page and review it before deleting.");
        return;
      }
      await reload();
      setStatus("Profile deleted.");
    } catch {
      setError("Could not delete your profile. Reload the page and try again.");
    } finally {
      setBusy(false);
    }
  };

  const exportJson = () => {
    const next = draft();
    if (!next) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(next, null, 2)], { type: "application/json" })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "formpilot-profile.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    const request = generation.current;
    setBusy(true);
    try {
      const next = parseProfile(JSON.parse(await file.text()));
      if (request !== generation.current) return;
      if (dirty && !window.confirm("Replace your unsaved edits with the imported profile?")) return;
      replaceDraft(next, "import");
      setDirty(true);
      setStatus("Imported. Review your details and choose Save to keep them.");
    } catch {
      if (request === generation.current) {
        setError("Import failed. Choose a valid FormPilot profile JSON file. Your edits are unchanged.");
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };

  if (mode === "loading") return <main class="page" role="status">Loading your profile…</main>;
  if (mode === "error") {
    return (
      <main class="page">
        <h1>FormPilot Profile</h1>
        <p role="alert">Could not read your local profile. Your saved data has not changed.</p>
        <button type="button" onClick={() => void reload()}>Try again</button>
      </main>
    );
  }
  if (mode === "locked") {
    return (
      <main class="page locked">
        <h1>Unlock your profile</h1>
        <p role="status">{status || "Your details are encrypted on this device. Unlock them for this Chrome session."}</p>
        <form onSubmit={(event) => { event.preventDefault(); void unlock(); }}>
          <label>
            Passphrase
            <input type="password" required autoFocus autoComplete="current-password" value={passphrase}
              onInput={(event) => { setPassphrase(event.currentTarget.value); setError(""); }} />
          </label>
          <button class="primary" disabled={busy}>{busy ? "Unlocking…" : "Unlock profile"}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        <details>
          <summary>Forgot your passphrase?</summary>
          <p>FormPilot cannot recover your passphrase. You can delete the encrypted profile and start again.</p>
          <button class="danger" type="button" onClick={remove} disabled={busy}>Delete profile</button>
        </details>
      </main>
    );
  }

  const repairing = original?.invalidCustom && !imported;
  const editorStatus = imported && hasProfile
    ? "Review this import. Saving replaces your profile and clears saved matches."
    : status || (hasProfile
      ? "Choose Save to keep your edits on this device."
      : "Start with a name or email. All fields are optional.");
  return (
    <main class="page">
      <form autoComplete="off" spellcheck={false} onSubmit={(event) => { event.preventDefault(); void persist(); }}
        onInput={(event) => {
          if ((event.target as HTMLInputElement).type === "file") return;
          setDirty(true);
          setError("");
          setStatus("Unsaved changes");
        }}>
        <header class="topbar">
          <div>
            <h1>FormPilot Profile</h1>
            <p role="status">{repairing && !original.interrupted
              ? "Review the JSON under Custom fields. Fix it and save to resume filling forms."
              : editorStatus}</p>
            {error && <p role="alert">{error}</p>}
          </div>
          <div class="actions">
            {savedEncrypted && <button type="button" disabled={busy} onClick={lock}>Lock profile</button>}
            <button class="primary" type="submit" disabled={busy}>{saving.current ? "Saving…" : "Save"}</button>
          </div>
        </header>
        <fieldset disabled={busy}>
          <p>Your details stay in this browser until you choose to fill a form. Review each value before filling.</p>
          <ProfileFields profile={profile} setProfile={setProfile} expanded={expanded} />

          <details open={expanded.custom}>
            <summary>Custom fields</summary>
            {repairing && <p>Check each entry for a unique key, a label and a value.</p>}
            <label>
              Custom fields (JSON)
              <textarea ref={customInput} value={customJson} aria-describedby="custom-example"
                onInput={(event) => setCustomJson(event.currentTarget.value)} spellcheck={false} />
            </label>
            <p id="custom-example">Example <code>{'[{"key":"team","label":"Team","value":"Design"}]'}</code></p>
          </details>

          <section class="checks">
            <h2>Settings</h2>
            {/* Update checked state before the form's input handler renders
                the first dirty draft. Waiting for change can undo the click. */}
            <label class="check">
              <input type="checkbox" checked={settings.encryptionEnabled}
                onInput={(event) => {
                  setSettings({ ...settings, encryptionEnabled: event.currentTarget.checked });
                  clearPasswords();
                }} />
              Encrypt local profile
            </label>
            {settings.encryptionEnabled ? (
              <>
                <p>Keep your passphrase safe. FormPilot cannot recover it. Chrome remembers it until you lock the profile or restart Chrome.</p>
                {savedEncrypted && <p>Leave both boxes empty to keep your current passphrase.</p>}
                <div class="grid">
                  <label>
                    New passphrase
                    <input type="password" autoComplete="new-password" required={!savedEncrypted} value={passphrase}
                      onInput={(event) => setPassphrase(event.currentTarget.value)} />
                  </label>
                  <label>
                    Confirm passphrase
                    <input ref={confirmationInput} type="password" autoComplete="new-password" required={!savedEncrypted} value={confirmation}
                      onInput={(event) => setConfirmation(event.currentTarget.value)} />
                  </label>
                </div>
              </>
            ) : savedEncrypted && <p>Saving will store this profile without encryption.</p>}
            <label class="check">
              <input type="checkbox" checked={settings.simulateTyping}
                onInput={(event) => setSettings({ ...settings, simulateTyping: event.currentTarget.checked })} />
              Simulate typing
            </label>
          </section>

          <section>
            <h2>Local data</h2>
            <p>Exports include your current edits. The JSON file is readable even if your profile is encrypted.</p>
            <div class="actions">
              <button type="button" onClick={exportJson}>Export JSON</button>
              <button type="button" onClick={() => fileInput.current?.click()}>Import JSON</button>
              <input hidden ref={fileInput} type="file" accept=".json,application/json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void importJson(file);
                }} />
              {hasProfile && <button class="danger" type="button" onClick={remove}>Delete profile</button>}
            </div>
          </section>
        </fieldset>
      </form>
    </main>
  );
}

function patchEntry<T>(items: T[], index: number, fallback: T, patch: Partial<T>): T[] {
  const next = items.slice();
  next[index] = { ...(next[index] ?? fallback), ...patch };
  return next;
}

function PrimaryChoice<T extends { label: string; primary?: boolean }>({ kind, records, update }: {
  kind: string;
  records: T[];
  update: (next: T[]) => void;
}) {
  const id = useId();
  if (records.length < 2) return null;
  const primary = primaryIndex(records);
  return (
    <div class="primary-choice">
      <label for={id}>Primary {kind}</label>
      <select id={id} value={primary ?? ""} aria-describedby="primary-hint" onInput={(event) => {
        const selected = Number(event.currentTarget.value);
        update(records.map((record, index) => ({ ...record, primary: index === selected })));
      }}>
        {primary === null && <option disabled value="">Multiple marked primary</option>}
        {records.map(({ label }, index) => (
          <option key={index} value={index}>{recordSuffix(label, index, records.length).trim()}</option>
        ))}
      </select>
    </div>
  );
}

function DateField({ label, value = "", update }: {
  label: string;
  value: string | undefined;
  update: (value: string) => void;
}) {
  const id = useId();
  const message = isProfileDate(value) ? "" : "Enter a valid date in YYYY-MM-DD format or clear this field.";
  return (
    <div class="date-field">
      <label>
        {label}
        <input type={message ? "text" : "date"} value={value}
          aria-describedby={message ? id : undefined} aria-invalid={Boolean(message)}
          ref={(input) => input?.setCustomValidity(message)}
          onInput={(event) => update(event.currentTarget.value)} />
      </label>
      {message && <p role="alert" id={id}>{message}</p>}
    </div>
  );
}

function ProfileFields({ profile, setProfile, expanded }: {
  profile: Profile;
  setProfile: Dispatch<StateUpdater<Profile>>;
  expanded: ReturnType<typeof expandedSections>;
}) {
  const emails = profile.contact.emails.length ? profile.contact.emails : EMPTY_PROFILE.contact.emails;
  const phones = profile.contact.phones.length ? profile.contact.phones : EMPTY_PROFILE.contact.phones;
  const addresses = profile.addresses.length ? profile.addresses : EMPTY_PROFILE.addresses;

  const updateIdentity = (key: keyof Profile["identity"], value: string) => {
    setProfile((current) => ({
      ...current,
      identity: { ...current.identity, [key]: value }
    }));
  };

  const updateEmail = (index: number, value: string) => {
    setProfile((current) => ({
      ...current,
      contact: {
        ...current.contact,
        emails: patchEntry(current.contact.emails, index, emails[index]!, { value })
      }
    }));
  };

  const updatePhone = (index: number, patch: Partial<typeof phones[number]>) => {
    setProfile((current) => ({
      ...current,
      contact: {
        ...current.contact,
        phones: patchEntry(current.contact.phones, index, phones[index]!, patch)
      }
    }));
  };

  const updateAddress = (index: number, patch: Partial<typeof addresses[number]>) => {
    setProfile((current) => ({
      ...current,
      addresses: patchEntry(current.addresses, index, addresses[index]!, patch)
    }));
  };

  const updateDocuments = (
    key: keyof NonNullable<Profile["documents"]>,
    value: string
  ) => {
    setProfile((current) => ({
      ...current,
      documents: { ...(current.documents ?? {}), [key]: value }
    }));
  };

  const updateWork = (key: keyof NonNullable<Profile["work"]>, value: string) => {
    setProfile((current) => ({
      ...current,
      work: { ...(current.work ?? {}), [key]: value }
    }));
  };

  return (
    <>
      {(emails.length > 1 || phones.length > 1 || addresses.length > 1) && (
        <section>
          <h2>Automatic suggestions</h2>
          <p id="primary-hint">
            Choose one primary record per group. If several are marked primary, FormPilot leaves the choice to you.
            Matches you saved for a specific form take priority.
          </p>
          <div class="grid">
            <PrimaryChoice kind="email" records={emails}
              update={(emails) => setProfile({ ...profile, contact: { ...profile.contact, emails } })} />
            <PrimaryChoice kind="phone" records={phones}
              update={(phones) => setProfile({ ...profile, contact: { ...profile.contact, phones } })} />
            <PrimaryChoice kind="address" records={addresses}
              update={(addresses) => setProfile({ ...profile, addresses })} />
          </div>
        </section>
      )}
      <section>
        <h2>Name and contact</h2>
        <div class="grid">
          <label>
            Given name
            <input value={profile.identity.givenName} onInput={(event) => updateIdentity("givenName", event.currentTarget.value)} />
          </label>
          <label>
            Family name
            <input value={profile.identity.familyName} onInput={(event) => updateIdentity("familyName", event.currentTarget.value)} />
          </label>
          {emails.map((email, index) => (
            <label key={index}>
              Email{recordSuffix(email.label, index, emails.length)}
              <input type="email" value={email.value} onInput={(event) => updateEmail(index, event.currentTarget.value)} />
            </label>
          ))}
        </div>
        {phones.map((phone, index) => (
          <div class="grid" key={index}>
            <label>
              Phone country code{recordSuffix(phone.label, index, phones.length)}
              <input type="tel" placeholder="+351" value={phone.countryCode} onInput={(event) => updatePhone(index, { countryCode: event.currentTarget.value })} />
            </label>
            <label>
              Phone number{recordSuffix(phone.label, index, phones.length)}
              <input type="tel" value={phone.number} onInput={(event) => updatePhone(index, { number: event.currentTarget.value })} />
            </label>
          </div>
        ))}
      </section>

      <details open={expanded.personal}>
        <summary>More personal details</summary>
        <div class="grid">
          <label>
            Middle name
            <input value={profile.identity.middleName ?? ""} onInput={(event) => updateIdentity("middleName", event.currentTarget.value)} />
          </label>
          <DateField label="Date of birth" value={profile.identity.dateOfBirth}
            update={(value) => updateIdentity("dateOfBirth", value)} />
          <label>
            Gender
            <input value={profile.identity.gender ?? ""} onInput={(event) => updateIdentity("gender", event.currentTarget.value)} />
          </label>
          <label>
            Place of birth
            <input value={profile.identity.placeOfBirth ?? ""} onInput={(event) => updateIdentity("placeOfBirth", event.currentTarget.value)} />
          </label>
          <label>
            Nationality
            <input value={profile.identity.nationality ?? ""} onInput={(event) => updateIdentity("nationality", event.currentTarget.value.toUpperCase())} />
          </label>
        </div>
      </details>

      {addresses.map((address, index) => (
        <details key={index} open={expanded.addresses[index] ?? false}>
          <summary>Address{recordSuffix(address.label, index, addresses.length)}</summary>
          <div class="grid">
            <label>
              Street
              <input value={address.street} onInput={(event) => updateAddress(index, { street: event.currentTarget.value })} />
            </label>
            <label>
              Street number
              <input value={address.streetNumber ?? ""} onInput={(event) => updateAddress(index, { streetNumber: event.currentTarget.value })} />
            </label>
            <label>
              Line 2
              <input value={address.line2 ?? ""} onInput={(event) => updateAddress(index, { line2: event.currentTarget.value })} />
            </label>
            <label>
              City
              <input value={address.city} onInput={(event) => updateAddress(index, { city: event.currentTarget.value })} />
            </label>
            <label>
              Region
              <input value={address.region ?? ""} onInput={(event) => updateAddress(index, { region: event.currentTarget.value })} />
            </label>
            <label>
              Postal code
              <input value={address.postalCode} onInput={(event) => updateAddress(index, { postalCode: event.currentTarget.value })} />
            </label>
            <label>
              Country name or code
              <input placeholder="Portugal or PT" value={address.country} onInput={(event) => updateAddress(index, { country: event.currentTarget.value })} />
            </label>
          </div>
        </details>
      ))}

      <details open={expanded.documents}>
        <summary>Documents</summary>
        <div class="grid">
          <label>
            Passport number
            <input value={profile.documents?.passportNumber ?? ""} onInput={(event) => updateDocuments("passportNumber", event.currentTarget.value)} />
          </label>
          <DateField label="Passport expiry" value={profile.documents?.passportExpiry}
            update={(value) => updateDocuments("passportExpiry", value)} />
          <label>
            Passport issuing country
            <input value={profile.documents?.passportIssuingCountry ?? ""} onInput={(event) => updateDocuments("passportIssuingCountry", event.currentTarget.value)} />
          </label>
          <label>
            National ID
            <input value={profile.documents?.nationalId ?? ""} onInput={(event) => updateDocuments("nationalId", event.currentTarget.value)} />
          </label>
          <label>
            Driver's license
            <input value={profile.documents?.driversLicense ?? ""} onInput={(event) => updateDocuments("driversLicense", event.currentTarget.value)} />
          </label>
          <label>
            Tax ID
            <input value={profile.documents?.taxId ?? ""} onInput={(event) => updateDocuments("taxId", event.currentTarget.value)} />
          </label>
        </div>
      </details>

      <details open={expanded.work}>
        <summary>Work</summary>
        <div class="grid">
          <label>
            Company
            <input value={profile.work?.company ?? ""} onInput={(event) => updateWork("company", event.currentTarget.value)} />
          </label>
          <label>
            Job title
            <input value={profile.work?.jobTitle ?? ""} onInput={(event) => updateWork("jobTitle", event.currentTarget.value)} />
          </label>
          <label>
            Website
            <input type="url" value={profile.work?.website ?? ""} onInput={(event) => updateWork("website", event.currentTarget.value)} />
          </label>
        </div>
      </details>
    </>
  );
}
