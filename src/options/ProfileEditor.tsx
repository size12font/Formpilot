import { useEffect, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import { cloneEmptyProfile, EMPTY_PROFILE, flattenProfile, parseProfile } from "../shared/profile";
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

export function ProfileEditor() {
  const [mode, setMode] = useState<"loading" | "edit" | "locked" | "error">("loading");
  const [profile, setProfile] = useState(cloneEmptyProfile);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [original, setOriginal] = useState<ProfileState>();
  const savedEncrypted = original?.settings.encryptionEnabled && !original.interrupted;
  const hasProfile = Boolean(original?.profile);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [customJson, setCustomJson] = useState("[]");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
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

  const replaceDraft = (next: Profile) => {
    setProfile(next);
    setCustomJson(JSON.stringify(next.custom, null, 2));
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
      if (state.profile) replaceDraft(state.profile);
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
      customInput.current?.focus();
    }
  };

  const persist = async () => {
    if (busy || saving.current) return;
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
      const result = await saveProfile(next, settings, passphrase, original);
      if (request !== generation.current) return;
      if (result === "changed") {
        setError("Another tab changed your profile. Export your edits before reloading this page.");
        return;
      }
      setDirty(false);
      if (result === "locked") {
        await reload();
        setStatus("Saved. Unlock your profile to use it in this session.");
        return;
      }
      replaceDraft(next);
      setOriginal({ settings, profile: next, locked: false, interrupted: false });
      setStatus(flattenProfile(next).length
        ? "Saved. Open FormPilot on a form to preview your details."
        : "Saved. Add at least one detail before previewing a form.");
      if (result === "session-error") {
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
      replaceDraft(unlocked);
      setOriginal({ settings, profile: unlocked, locked: false, interrupted: false });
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
      replaceDraft(next);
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
            <p role="status">{status || (hasProfile
              ? "Choose Save to keep your edits on this device."
              : "Start with a name or email. All fields are optional.")}</p>
            {error && <p role="alert">{error}</p>}
          </div>
          <div class="actions">
            {savedEncrypted && <button type="button" disabled={busy} onClick={lock}>Lock profile</button>}
            <button class="primary" type="submit" disabled={busy}>{saving.current ? "Saving…" : "Save"}</button>
          </div>
        </header>
        <fieldset disabled={busy}>
          <p>Your details stay in this browser until you choose to fill a form. Review each value before filling.</p>
          {(profile.contact.emails.length > 1 || profile.contact.phones.length > 1 || profile.addresses.length > 1) &&
            <p>Only the first email, phone and address appear here. Saving keeps the other entries.</p>}
          <ProfileFields profile={profile} setProfile={setProfile} />

          <section>
            <h2>Custom fields</h2>
            <label>
              Custom fields (JSON)
              <textarea ref={customInput} value={customJson} aria-describedby="custom-example"
                onInput={(event) => setCustomJson(event.currentTarget.value)} spellcheck={false} />
            </label>
            <p id="custom-example">Example <code>{'[{"key":"team","label":"Team","value":"Design"}]'}</code></p>
          </section>

          <section class="checks">
            <h2>Settings</h2>
            <label class="check">
              <input type="checkbox" checked={settings.encryptionEnabled}
                onChange={(event) => {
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
                onChange={(event) => setSettings({ ...settings, simulateTyping: event.currentTarget.checked })} />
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

function ProfileFields({ profile, setProfile }: {
  profile: Profile;
  setProfile: Dispatch<StateUpdater<Profile>>;
}) {
  const email = profile.contact.emails[0] ?? EMPTY_PROFILE.contact.emails[0]!;
  const phone = profile.contact.phones[0] ?? EMPTY_PROFILE.contact.phones[0]!;
  const address = profile.addresses[0] ?? EMPTY_PROFILE.addresses[0]!;

  const updateIdentity = (key: keyof Profile["identity"], value: string) => {
    setProfile((current) => ({
      ...current,
      identity: { ...current.identity, [key]: value }
    }));
  };

  const updateEmail = (value: string) => {
    setProfile((current) => ({
      ...current,
      contact: {
        ...current.contact,
        emails: [{ ...email, value }, ...current.contact.emails.slice(1)]
      }
    }));
  };

  const updatePhone = (patch: Partial<typeof phone>) => {
    setProfile((current) => ({
      ...current,
      contact: {
        ...current.contact,
        phones: [{ ...phone, ...patch }, ...current.contact.phones.slice(1)]
      }
    }));
  };

  const updateAddress = (patch: Partial<typeof address>) => {
    setProfile((current) => ({
      ...current,
      addresses: [{ ...address, ...patch }, ...current.addresses.slice(1)]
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
      <section>
        <h2>Identity</h2>
        <div class="grid">
          <label>
            Given name
            <input value={profile.identity.givenName} onInput={(event) => updateIdentity("givenName", event.currentTarget.value)} />
          </label>
          <label>
            Family name
            <input value={profile.identity.familyName} onInput={(event) => updateIdentity("familyName", event.currentTarget.value)} />
          </label>
          <label>
            Middle name
            <input value={profile.identity.middleName ?? ""} onInput={(event) => updateIdentity("middleName", event.currentTarget.value)} />
          </label>
          <label>
            Date of birth
            <input type="date" value={profile.identity.dateOfBirth ?? ""} onInput={(event) => updateIdentity("dateOfBirth", event.currentTarget.value)} />
          </label>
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
      </section>

      <section>
        <h2>Contact</h2>
        <div class="grid">
          <label>
            Email
            <input type="email" value={email.value} onInput={(event) => updateEmail(event.currentTarget.value)} />
          </label>
          <label>
            Phone country code
            <input placeholder="+351" value={phone.countryCode} onInput={(event) => updatePhone({ countryCode: event.currentTarget.value })} />
          </label>
          <label>
            Phone number
            <input type="tel" value={phone.number} onInput={(event) => updatePhone({ number: event.currentTarget.value })} />
          </label>
        </div>
      </section>

      <section>
        <h2>Address</h2>
        <div class="grid">
          <label>
            Street
            <input value={address.street} onInput={(event) => updateAddress({ street: event.currentTarget.value })} />
          </label>
          <label>
            Street number
            <input value={address.streetNumber ?? ""} onInput={(event) => updateAddress({ streetNumber: event.currentTarget.value })} />
          </label>
          <label>
            Line 2
            <input value={address.line2 ?? ""} onInput={(event) => updateAddress({ line2: event.currentTarget.value })} />
          </label>
          <label>
            City
            <input value={address.city} onInput={(event) => updateAddress({ city: event.currentTarget.value })} />
          </label>
          <label>
            Region
            <input value={address.region ?? ""} onInput={(event) => updateAddress({ region: event.currentTarget.value })} />
          </label>
          <label>
            Postal code
            <input value={address.postalCode} onInput={(event) => updateAddress({ postalCode: event.currentTarget.value })} />
          </label>
          <label>
            Country (two-letter code)
            <input maxLength={2} pattern="[A-Za-z]{2}" placeholder="PT" value={address.country} onInput={(event) => updateAddress({ country: event.currentTarget.value.toUpperCase() })} />
          </label>
        </div>
      </section>

      <section>
        <h2>Documents</h2>
        <div class="grid">
          <label>
            Passport number
            <input value={profile.documents?.passportNumber ?? ""} onInput={(event) => updateDocuments("passportNumber", event.currentTarget.value)} />
          </label>
          <label>
            Passport expiry
            <input type="date" value={profile.documents?.passportExpiry ?? ""} onInput={(event) => updateDocuments("passportExpiry", event.currentTarget.value)} />
          </label>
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
      </section>

      <section>
        <h2>Work</h2>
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
      </section>
    </>
  );
}
