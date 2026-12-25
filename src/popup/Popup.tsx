import { useEffect, useState } from "preact/hooks";
import { flattenProfile } from "../shared/profile";
import { loadProfile } from "../shared/storage";
import type { RequestFillResponse } from "../shared/types";

const steps = {
  loading: ["Checking your profile…", "Loading…"],
  empty: ["Start with a name or email. You can add more details later.", "Create profile"],
  locked: ["Your profile is locked. Unlock it for this Chrome session.", "Unlock profile"],
  interrupted: ["Encryption was interrupted. Review your profile and save it again.", "Review profile"],
  repair: ["Your saved custom fields need attention. Review them before filling forms.", "Review profile"],
  error: ["Could not read your profile. Check your settings and try again.", "Open settings"],
  ready: ["Review the suggested values on the page before filling.", "Preview this form"]
};

export function Popup() {
  const [step, setStep] = useState<keyof typeof steps>("loading");
  const [profileFields, setProfileFields] = useState(0);
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<RequestFillResponse>();
  const [shortcut, setShortcut] = useState("");

  useEffect(() => {
    let current = true;
    void loadProfile().then(({ profile, locked, interrupted, invalidCustom }) => {
      if (!current) return;
      const count = profile && !invalidCustom ? flattenProfile(profile).length : 0;
      setProfileFields(count);
      if (locked) setStep("locked");
      else if (interrupted) setStep("interrupted");
      else if (invalidCustom) setStep("repair");
      else setStep(count ? "ready" : "empty");
    }).catch(() => setStep("error"));
    void chrome.commands?.getAll().then((commands) => {
      const command = commands.find((item) => item.name === "fill-current-form");
      if (current && command?.shortcut) setShortcut(command.shortcut);
    }).catch(() => undefined);
    return () => { current = false; };
  }, []);

  const openSettings = async () => {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("/options.html") });
    } catch {
      setResponse({ ok: false, message: "Could not open Settings. Reopen FormPilot and try again." });
    }
  };

  const preview = async () => {
    if (step !== "ready") return openSettings();
    setBusy(true);
    setResponse(undefined);
    try {
      const tab = new URLSearchParams(location.search).get("tab");
      const result: RequestFillResponse = await chrome.runtime.sendMessage({
        kind: "REQUEST_FILL",
        ...(tab ? { tabId: Number(tab) } : {})
      });
      if (!result?.message) throw new Error("No response");
      setResponse(result);
      if (result.diagnostics?.readiness === "no-profile") setStep("error");
    } catch {
      setResponse({ ok: false, message: "Could not open a preview. Reload the page and try again." });
    } finally {
      setBusy(false);
    }
  };

  const [instruction, action] = steps[step];
  const status = busy ? "Reading page" : response?.message ?? "Ready";
  function hint() {
    if (step !== "ready") return "Your profile stays in this browser.";
    if (!response?.ok) return "FormPilot fills only checked fields and never submits.";
    const stats = response.diagnostics;
    if (stats?.ready) return "Close this popup to review the fields on the page.";
    if (stats && !stats.lowConfidence && !stats.unresolvedOption) {
      return stats.skippedPrefilled === stats.extractedFields
        ? "The fields already have values. FormPilot will leave them alone."
        : "No eligible fields. Protected fields and existing answers stay unchanged.";
    }
    return "No automatic matches. Choose a profile field in the preview.";
  }

  return (
    <main
      data-formpilot-status={status}
      data-profile-fields={profileFields}
      data-diagnostics={response?.diagnostics ? JSON.stringify(response.diagnostics) : ""}
      data-request-id={response?.requestId ?? ""}
    >
      <header>
        <h1>FormPilot</h1>
        {step === "ready" && <button type="button" onClick={openSettings}>Settings</button>}
      </header>
      <div>
        <p role="status" aria-live="polite">
          {busy ? "Looking for fields on this page…" : response?.message ?? instruction}
        </p>
        <div class="hint">{hint()}</div>
      </div>
      <button class="primary" type="button" onClick={preview} disabled={step === "loading" || busy}>
        {busy ? "Reading page…" : response?.ok && step === "ready" ? "Refresh preview" : action}
      </button>
      {step === "ready" && (
        <footer>
          <span>{profileFields} saved {profileFields === 1 ? "field" : "fields"}</span>
          {shortcut && <kbd title="Preview this form">{shortcut}</kbd>}
        </footer>
      )}
    </main>
  );
}
