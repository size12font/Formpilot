import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { activeModal } from "../domRoots";
import { highlightField } from "../highlight";
import type { FillPlan, FillPlanEntry, MappingCorrection, RequestFillResponse, VerifyResult } from "../../shared/types";

export interface OverlayProps {
  plan: FillPlan;
  profileFields: Array<{ key: string; label: string }>;
  onCancel: () => void;
  onFill: (entries: FillPlanEntry[]) => Promise<VerifyResult[]>;
  onReviewStep: (formKey: string) => Promise<RequestFillResponse | null>;
  onSave: (corrections: MappingCorrection[]) => Promise<void>;
  onHighlight: (fieldId: string | null) => void;
  onCorrect: (correction: MappingCorrection) => Promise<FillPlanEntry | null>;
}

interface RowState extends FillPlanEntry {
  enabled: boolean;
  edited: boolean;
  textEdited?: boolean;
  result?: VerifyResult["status"] | undefined;
}

const outcomes = {
  ok: "Filled",
  cleared: "Page cleared it",
  mismatch: "Value changed",
  failed: "Could not verify",
  invalid: "Check format",
  detached: "Field removed",
  blocked: "Field changed",
  unsupported: "Fill manually"
};

function editError(row: RowState): string | undefined {
  if (row.status !== "ready" || !row.enabled) return;
  if (!row.value.trim()) return "Enter a value or uncheck this field.";
  if (row.maxLength !== undefined && row.value.length > row.maxLength) {
    return `Use at most ${row.maxLength} characters or uncheck this field.`;
  }
}

function needsReview(row: RowState): boolean {
  if (row.result) return row.result !== "ok";
  if (row.edited && row.profileKey === "SKIP") return false;
  return row.status === "low-confidence" || row.status === "unresolved-option" || Boolean(editError(row));
}

function warningText(warning: string | undefined): string {
  if (warning === "too-long") return "Too long for this field. Enter a shorter value on the page.";
  if (warning === "single-line") return "This field accepts one line. Choose a different value or fill it on the page.";
  return "Check the format before filling.";
}

function statusLabel(row: RowState): string {
  if (row.result) return outcomes[row.result];
  if (row.status === "skipped-sensitive") return "Protected";
  if (row.status === "skipped-prefilled") return "Already filled";
  if (row.status === "blocked") return "Fill manually";
  if (row.status === "low-confidence") return row.edited && row.profileKey === "SKIP" ? "Skipped" : "No match";
  if (row.status === "unresolved-option") return "No matching option";
  if (editError(row)) return "Check value";
  return row.enabled ? "Ready" : "Skipped";
}

function Overlay(props: OverlayProps) {
  const [rows, setRows] = useState<RowState[]>(props.plan.entries.map((entry) => ({
    ...entry, enabled: entry.status === "ready" && entry.newOnStep !== false, edited: false
  })));
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<"confirm" | "reading" | "retry">();
  const [minimised, setMinimised] = useState(false);
  const restore = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy || !restore.current) return;
    if (document.activeElement === document.body) restore.current.focus({ preventScroll: true });
    restore.current = null;
  }, [busy]);
  const summary = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (review) summary.current?.focus({ preventScroll: true });
  }, [review]);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const forms = props.plan.forms ?? [];
  const [selectedFormKey, setSelectedFormKey] = useState(
    props.plan.selectedFormKey ?? forms[0]?.key
  );
  const selectedForm = forms.find((form) => form.key === selectedFormKey);
  const embeddedOrigin = selectedForm?.embeddedOrigin;
  const visibleRows = rows.filter((row) => !selectedFormKey || row.formKey === selectedFormKey);
  const selected = visibleRows.filter((row) => row.enabled && row.status === "ready");
  const invalid = selected.some((row) => editError(row));
  const issues = visibleRows.filter(needsReview);
  const list = useRef<HTMLDivElement>(null);
  const lastIssue = useRef<string>();
  const nextIssue = () => {
    const index = issues.findIndex((row) => row.fieldId === lastIssue.current);
    const target = issues[(index + 1) % issues.length];
    if (!target) return;
    lastIssue.current = target.fieldId;
    const row = list.current?.querySelectorAll<HTMLElement>(".fp-row")[visibleRows.indexOf(target)];
    const control = row?.querySelector<HTMLElement>('[aria-invalid="true"],select');
    row?.scrollIntoView({ block: "center" });
    control?.focus({ preventScroll: true });
  };
  const corrections = visibleRows.filter((row) => row.edited && row.status === "ready");
  const refreshed = visibleRows.some((row) => row.newOnStep !== undefined);
  const canReview = selectedForm?.supportsStepReview && (refreshed || visibleRows.some((row) => row.result));
  const newFields = visibleRows.filter((row) => row.newOnStep).length;

  const reviewStep = async () => {
    if (busy || !selectedFormKey) return;
    setMinimised(false);
    if (!review && rows.some((row) =>
      (row.edited && row.status === "ready") || (row.textEdited && row.result !== "ok")
    )) {
      setNotice({ message: "A new preview drops unsaved choices and edits. Values on the page will stay as they are." });
      setReview("confirm");
      return;
    }
    setReview("reading");
    setNotice({ message: "Checking this form for new fields…" });
    try {
      const result = await props.onReviewStep(selectedFormKey);
      if (result?.ok) return; // The new preview has replaced this one.
      setNotice({ message: result?.message ?? "This preview expired. Open a new preview.", error: true });
    } catch {
      setNotice({ message: "Could not read this form. Open a new preview.", error: true });
    }
    // Extraction has retired the old field references. Never offer a stale Fill.
    setReview("retry");
  };

  const updateRow = (fieldId: string, patch: Partial<RowState>) => {
    setNotice(undefined);
    setRows((current) => current.map((row) =>
      row.fieldId === fieldId ? { ...row, ...patch, result: undefined } : row
    ));
  };

  const correctProfileKey = async (row: RowState, select: HTMLSelectElement) => {
    const profileKey = select.value;
    restore.current = select;
    setBusy(true);
    try {
      const entry = await props.onCorrect({ fieldId: row.fieldId, profileKey, transform: "none" });
      if (!entry || entry.status === "blocked") throw new Error("Preview unavailable");
      updateRow(row.fieldId, {
        selectedOptionValue: undefined, warning: undefined, savedMatch: false,
        ...entry, enabled: entry.status === "ready", edited: true, textEdited: false
      });
    } catch {
      select.value = row.profileKey;
      setNotice({ message: "Could not update this field. Open a new preview.", error: true });
    } finally {
      setBusy(false);
    }
  };

  const fill = async () => {
    if (invalid || !selected.length || busy) return;
    setBusy(true);
    setNotice({ message: "Filling and checking the selected fields…" });
    try {
      const results = await props.onFill(selected);
      if (!results?.length) throw new Error("Preview unavailable");
      const statuses = new Map(results.map(({ fieldId, status }) => [fieldId, status]));
      const count = selected.filter((row) => statuses.get(row.fieldId) === "ok").length;
      const left = selected.length - count;
      setRows((current) => current.map((row) => {
        if (!selected.includes(row)) return row;
        const result = statuses.get(row.fieldId) ?? "failed";
        return { ...row, result, enabled: false };
      }));
      setNotice(left
        ? { message: `Verified ${count} of ${selected.length}. Review the flagged fields before submitting.`, error: true }
        : { message: `Filled and verified ${count} ${count === 1 ? "field" : "fields"}. Review the page before submitting.` }
      );
    } catch {
      setNotice({ message: "Could not confirm the fill. Check the page and open a new preview.", error: true });
    } finally {
      setBusy(false);
      if (document.activeElement === document.body) summary.current?.focus({ preventScroll: true });
    }
  };

  const save = async () => {
    restore.current = summary.current;
    setBusy(true);
    try {
      await props.onSave(corrections.map(({ fieldId, profileKey, transform }) => ({
        fieldId, profileKey, transform
      })));
      setRows((current) => current.map((row) =>
        corrections.includes(row) ? { ...row, edited: false, savedMatch: true } : row
      ));
      setNotice({ message: "Saved the field matches for this form. Edited values apply once." });
    } catch {
      setNotice({ message: "Could not save the matches. Open a new preview and try again.", error: true });
    } finally {
      setBusy(false);
    }
  };

  function guidance() {
    if (invalid) return "Correct or uncheck the flagged values before filling.";
    if (corrections.length) return "Changes apply once. Save matches to reuse the field choices.";
    if (refreshed && !visibleRows.some((row) => row.result)) {
      const count = newFields === 1 ? "1 new field" : `${newFields || "No"} new fields`;
      if (selected.length) return `${count} on this step. Review the checked fields before filling.`;
      if (visibleRows.some((row) => row.status === "ready")) return `${count} on this step. Check a field to fill it.`;
      return `${count} on this step. No automatic matches to fill.`;
    }
    if (selected.length) return "Only checked fields will be filled. You decide when to submit.";
    if (issues.length) return "Choose a profile field to preview a match, or complete the form yourself.";
    if (visibleRows.every((row) => row.status === "skipped-prefilled" || row.result === "ok")) {
      return "These fields already have values. FormPilot will leave them alone.";
    }
    if (visibleRows.some((row) => row.status === "ready" && !row.result)) {
      return "Check a field to include it in this fill.";
    }
    return "Nothing to fill here. Complete any remaining fields on the page.";
  }

  return (
    <section class={minimised ? "fp-panel fp-minimised" : "fp-panel"} role="dialog" aria-label="FormPilot preview"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.isComposing) {
          event.preventDefault();
          props.onCancel();
        }
      }}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <header class="fp-header">
        <div>
          <h2>FormPilot</h2>
          <p>{forms.length === 1 ? forms[0]?.label : "Review your matches"}</p>
        </div>
        <button class="fp-icon" type="button" onClick={props.onCancel} aria-label="Close preview">×</button>
        {!review && issues.length > 0 && (visibleRows.length > 5 || invalid || issues.some((row) => row.result)) && (
          <button class="fp-review" type="button" disabled={busy} onClick={nextIssue}>
            Next issue ({issues.length})
          </button>
        )}
      </header>
      {embeddedOrigin && (
        <p class="fp-origin" id="fp-origin" aria-live="polite">
          {embeddedOrigin === "null"
            ? "Chrome can’t identify the site behind this embedded form. Check it before filling."
            : <>Embedded form on <bdi dir="ltr">{embeddedOrigin}</bdi></>}
        </p>
      )}
      {!review && <div class="fp-rows" ref={list}>
        {forms.length > 1 && (
          <label class="fp-form-select">
            Form
            <select value={selectedFormKey} disabled={busy} onChange={(event) => {
              setSelectedFormKey(event.currentTarget.value);
              setNotice(undefined);
            }}>
              {forms.map((form) => (
                <option value={form.key} key={form.key}>
                  {form.embeddedOrigin && `${form.embeddedOrigin === "null" ? "Unknown site" : form.embeddedOrigin} · `}
                  {form.label} ({form.fieldCount})
                </option>
              ))}
            </select>
          </label>
        )}
        {visibleRows.map((row, index) => {
          const label = row.label || `Field ${index + 1}`;
          const locked = row.status.startsWith("skipped-") || row.status === "blocked";
          const disabled = busy || row.result === "ok";
          const status = row.newOnStep && !row.result ? `New · ${statusLabel(row)}` : statusLabel(row);
          const error = editError(row);
          const description = [
            `status-${index}`,
            (error || row.warning) && `warning-${index}`,
            row.savedMatch && `saved-${index}`
          ].filter(Boolean).join(" ");
          const ValueEditor = row.controlKind === "textarea" || row.controlKind === "contenteditable"
            ? "textarea" : "input";
          if (locked) return (
            <div class="fp-row fp-protected" key={row.fieldId}>
              <span>{label}</span><span>{status}</span>
            </div>
          );
          return (
            <article
              class={`fp-row fp-${error ? "invalid" : row.result ?? row.status}`}
              key={row.fieldId}
              onMouseEnter={() => props.onHighlight(row.fieldId)}
              onMouseLeave={() => props.onHighlight(null)}
              onFocusIn={() => props.onHighlight(row.fieldId)}
              onFocusOut={() => props.onHighlight(null)}
            >
              <label class="fp-check">
                <input
                  type="checkbox"
                  checked={row.enabled}
                  aria-describedby={description}
                  disabled={disabled || row.status !== "ready"}
                  onChange={(event) => updateRow(row.fieldId, { enabled: event.currentTarget.checked })}
                />
                <span>{label}</span>
              </label>
              {row.status === "ready" && <ValueEditor
                class="fp-value"
                aria-label={`Value for ${label}`}
                aria-describedby={description}
                aria-invalid={Boolean(error)}
                autoComplete="off"
                spellcheck={false}
                value={row.value}
                disabled={disabled}
                readOnly={Boolean(row.selectedOptionValue)}
                onInput={(event) => updateRow(row.fieldId, { value: event.currentTarget.value, textEdited: true })}
              />}
              {(error || row.warning) && <p class="fp-warning" id={`warning-${index}`}>
                {error ?? warningText(row.warning)}
              </p>}
              <div class="fp-meta">
                <select
                  aria-label={`Profile field for ${label}`}
                  aria-describedby={description}
                  value={row.profileKey}
                  disabled={disabled}
                  onChange={(event) => void correctProfileKey(row, event.currentTarget)}
                >
                  <option value="SKIP">Skip this field</option>
                  {props.profileFields.map(({ key, label }) => (
                    <option value={key} key={key}>
                      {key === row.profileKey && row.transform === "name:full" ? "Full name" : label}
                    </option>
                  ))}
                </select>
                <span id={`status-${index}`}>{status}</span>
              </div>
              {row.savedMatch && <p id={`saved-${index}`}>You saved this match for this form.</p>}
            </article>
          );
        })}
      </div>}
      <p ref={summary} tabIndex={-1} role="status" aria-live="polite" class={notice?.error || invalid ? "fp-message fp-error" : "fp-message"}>
        {notice?.message ?? guidance()}
      </p>
      <footer class="fp-actions">
        {review === "confirm"
          ? <button type="button" onClick={() => {
              setNotice(undefined);
              setReview(undefined);
              summary.current?.focus({ preventScroll: true });
            }}>Go back</button>
          : canReview && !review
            ? <button type="button" disabled={busy} aria-expanded={!minimised}
                aria-label={minimised ? "Show FormPilot preview" : "Minimise preview"}
                onClick={() => setMinimised(!minimised)}>
                {minimised ? "FormPilot ↑" : "Minimise"}
              </button>
            : <button type="button" onClick={props.onCancel}>Close</button>}
        {!minimised && !review && corrections.length > 0 && (
          <button type="button" onClick={save} disabled={busy}>Save matches</button>
        )}
        {canReview && review !== "reading" && (
          <button class={review || minimised || !selected.length ? "fp-primary" : undefined}
            type="button" onClick={reviewStep} disabled={busy}>
            {review === "confirm" ? "Discard and review" : review === "retry" ? "Try again" : "Review this step"}
          </button>
        )}
        {!minimised && !review && (!canReview || selected.length > 0) && <button class="fp-primary" type="button" onClick={fill} disabled={busy || invalid || !selected.length}
          aria-describedby={embeddedOrigin ? "fp-origin" : undefined}>
          Fill ({selected.length})
        </button>}
        {minimised && <button class="fp-icon" type="button" onClick={props.onCancel} aria-label="Close preview">×</button>}
      </footer>
    </section>
  );
}

const STYLE = `
  :host { all: initial; color-scheme: light; }
  :host([popover]) { padding: 0; border: 0; width: 0; height: 0; overflow: visible; }
  .fp-panel {
    position: fixed;
    top: 16px;
    right: 16px;
    z-index: 2147483647;
    width: min(368px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    display: flex;
    flex-direction: column;
    font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: #111827;
    background: #ffffff;
    border: 1px solid #d1d5db;
    box-shadow: 0 18px 50px rgba(17, 24, 39, 0.2);
    border-radius: 12px;
    overflow: hidden;
  }
  .fp-header, .fp-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid #e5e7eb;
  }
  .fp-header div { min-width: 0; flex: 1; }
  .fp-header .fp-icon { order: 1; }
  .fp-review { color: #92400e; background: #fffbeb; border-color: #fcd34d; font-weight: 600; font-size: 12px; }
  .fp-header p { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
  .fp-header button { flex-shrink: 0; }
  .fp-actions { flex-wrap: wrap; border-top: 1px solid #e5e7eb; border-bottom: 0; }
  .fp-minimised { top: auto; bottom: 16px; width: fit-content; max-width: calc(100vw - 32px); }
  .fp-minimised > :not(.fp-actions) { display: none; }
  .fp-minimised .fp-actions { padding: 6px; border: 0; }
  h2 { font-size: 16px; margin: 0; font-weight: 700; }
  p { margin: 2px 0 0; color: #475569; font-size: 12px; }
  button, input, textarea, select {
    font: inherit;
    border-radius: 6px;
    border: 1px solid #d1d5db;
    background: #fff;
    color: #111827;
  }
  button { padding: 7px 10px; cursor: pointer; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .fp-primary { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 700; }
  .fp-icon { width: 28px; height: 28px; padding: 0; }
  .fp-rows {
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding: 8px;
    display: grid;
    gap: 8px;
  }
  .fp-row { grid-template-columns: minmax(0, 1fr); min-width: 0; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; display: grid; gap: 7px; }
  .fp-check { display: grid; grid-template-columns: 18px 1fr; gap: 6px; align-items: start; font-weight: 650; }
  .fp-check span { min-width: 0; overflow-wrap: anywhere; }
  .fp-value { width: 100%; box-sizing: border-box; padding: 7px 8px; }
  textarea.fp-value { min-height: 5em; resize: vertical; }
  .fp-meta { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
  .fp-meta select { min-width: 0; width: 100%; padding: 6px 7px; }
  .fp-meta span { color: #4b5563; font-size: 12px; }
  :focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
  .fp-row:focus-within { border-color: #2563eb; }
  .fp-check input { margin: 2px; accent-color: #2563eb; }
  .fp-form-select { min-width: 0; display: grid; gap: 5px; font-weight: 650; }
  .fp-form-select select { min-width: 0; padding: 8px; }
  .fp-origin { background: #fffbeb; color: #78350f; padding: 8px 12px; margin: 0; overflow-wrap: anywhere; }
  .fp-origin bdi { font-weight: 650; }
  .fp-protected { display: flex; justify-content: space-between; gap: 8px; overflow-wrap: anywhere; background: #f8fafc; color: #475569; }
  .fp-protected span:last-child { text-align: right; }
  .fp-message { padding: 9px 12px; color: #1e40af; background: #eff6ff; margin: 0; }
  .fp-warning { color: #92400e; }
  .fp-ok .fp-meta span { color: #166534; }
  .fp-error { color: #991b1b; background: #fef2f2; }
  .fp-ok { border-color: #16a34a; }
  .fp-cleared, .fp-failed, .fp-invalid, .fp-detached, .fp-blocked, .fp-unsupported { border-color: #dc2626; }
  .fp-mismatch, .fp-unresolved-option, .fp-low-confidence { border-color: #d97706; }
  .fp-value[aria-invalid="true"] { border-color: #dc2626; }
  @media (max-width: 340px) {
    .fp-meta { grid-template-columns: minmax(0, 1fr); gap: 4px; }
    .fp-actions { padding: 8px; gap: 4px; }
    .fp-actions button { padding: 7px 6px; }
  }
`;

let cleanup: (() => void) | undefined;

export function closeOverlay(): void {
  cleanup?.();
}

export function mountOverlay(props: OverlayProps): void {
  closeOverlay();
  const previous = document.activeElement;
  const host = document.createElement("div");
  host.dataset.formpilotOverlay = "true";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  const root = document.createElement("div");
  shadow.append(style, root);
  const modal = activeModal();
  if (modal) {
    // A sibling of a modal is inert regardless of z-index. Use a manual
    // popover inside it so the dialog's clipping and transforms do not apply.
    host.popover = "manual";
    modal.append(host);
    host.showPopover();
    modal.addEventListener("close", closeOverlay, { once: true });
  } else {
    document.documentElement.append(host);
  }
  // A framework can remove a dialog or the preview without a close event.
  // Watch only this chain of parents, not every mutation on the page.
  const observer = new MutationObserver(() => {
    if (!host.isConnected || (modal && !modal.contains(host))) closeOverlay();
  });
  for (let node: Node | null = host; node; node = node instanceof ShadowRoot ? node.host : node.parentNode) {
    if (node.parentNode) observer.observe(node.parentNode, { childList: true });
  }
  cleanup = () => {
    observer.disconnect();
    cleanup = undefined;
    modal?.removeEventListener("close", closeOverlay);
    const restoreFocus = Boolean(shadow.activeElement);
    render(null, root);
    host.remove();
    highlightField(null);
    if (restoreFocus && previous instanceof HTMLElement && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
    props.onCancel();
  };
  render(<Overlay {...props} onCancel={closeOverlay} />, root);
  root.querySelector("button")?.focus({ preventScroll: true });
}
