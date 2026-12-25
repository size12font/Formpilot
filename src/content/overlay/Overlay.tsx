import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { activeModal } from "../domRoots";
import { highlightField } from "../highlight";
import type { FillPlan, FillPlanEntry, MappingCorrection, VerifyResult } from "../../shared/types";

export interface OverlayProps {
  plan: FillPlan;
  profileFields: Array<{ key: string; label: string }>;
  onCancel: () => void;
  onFill: (entries: FillPlanEntry[]) => Promise<VerifyResult[]>;
  onSave: (corrections: MappingCorrection[]) => Promise<void>;
  onHighlight: (fieldId: string | null) => void;
  onCorrect: (correction: MappingCorrection) => Promise<FillPlanEntry | null>;
}

interface RowState extends FillPlanEntry {
  enabled: boolean;
  edited: boolean;
  result?: VerifyResult["status"] | undefined;
}

const outcomes = {
  ok: "Filled",
  cleared: "Page cleared it",
  mismatch: "Value changed",
  failed: "Could not verify",
  invalid: "Check format",
  detached: "Field removed",
  blocked: "Skipped",
  unsupported: "Fill manually"
};

function statusLabel(row: RowState): string {
  if (row.result) return outcomes[row.result];
  if (row.status === "skipped-sensitive") return "Protected";
  if (row.status === "skipped-prefilled") return "Already filled";
  if (row.status === "blocked") return "Fill manually";
  if (row.status === "low-confidence") return "Choose a field";
  if (row.status === "unresolved-option") return "No matching option";
  if (!row.value.trim()) return "Empty";
  return row.enabled ? "Ready" : "Skipped";
}

function Overlay(props: OverlayProps) {
  const [rows, setRows] = useState<RowState[]>(props.plan.entries.map((entry) => ({
    ...entry, enabled: entry.status === "ready", edited: false
  })));
  const [busy, setBusy] = useState(false);
  const restore = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy || !restore.current) return;
    if (document.activeElement === document.body) restore.current.focus({ preventScroll: true });
    restore.current = null;
  }, [busy]);
  const summary = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const forms = props.plan.forms ?? [];
  const [selectedFormKey, setSelectedFormKey] = useState(
    props.plan.selectedFormKey ?? forms[0]?.key
  );
  const visibleRows = rows.filter((row) => !selectedFormKey || row.formKey === selectedFormKey);
  const selected = visibleRows.filter((row) =>
    row.enabled && row.status === "ready" && row.value.trim() && row.result !== "ok"
  );
  const corrections = visibleRows.filter((row) => row.edited && row.status === "ready");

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
        selectedOptionValue: undefined, warning: undefined,
        ...entry, enabled: entry.status === "ready", edited: true
      });
    } catch {
      select.value = row.profileKey;
      setNotice({ message: "Could not update this field. Open a new preview.", error: true });
    } finally {
      setBusy(false);
    }
  };

  const fill = async () => {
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
        ? { message: `Verified ${count} of ${selected.length}. Check the flagged fields on the page.`, error: true }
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
        corrections.includes(row) ? { ...row, edited: false } : row
      ));
      setNotice({ message: "Saved the field matches for this form. Edited values apply once." });
    } catch {
      setNotice({ message: "Could not save the matches. Open a new preview and try again.", error: true });
    } finally {
      setBusy(false);
    }
  };

  const guidance = selected.length
    ? corrections.length
      ? "This choice applies once. Save matches to reuse it on this form."
      : "Only checked fields will be filled. You decide when to submit."
    : visibleRows.some((row) => row.status === "ready" && !row.result)
      ? "Select a field with a value to fill it."
      : "No fields selected. Review the matches or open a new preview on the next step.";

  return (
    <section class="fp-panel" role="dialog" aria-label="FormPilot preview"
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
      </header>
      <div class="fp-rows">
        {forms.length > 1 && (
          <label class="fp-form-select">
            Form
            <select value={selectedFormKey} disabled={busy} onChange={(event) => {
              setSelectedFormKey(event.currentTarget.value);
              setNotice(undefined);
            }}>
              {forms.map((form) => (
                <option value={form.key} key={form.key}>{form.label} ({form.fieldCount})</option>
              ))}
            </select>
          </label>
        )}
        {visibleRows.map((row, index) => {
          const label = row.label || `Field ${index + 1}`;
          const locked = row.status.startsWith("skipped-") || row.status === "blocked";
          const disabled = busy || row.result === "ok";
          const status = statusLabel(row);
          if (locked) return (
            <div class="fp-row fp-protected" key={row.fieldId}>
              <span>{label}</span><span>{status}</span>
            </div>
          );
          return (
            <article
              class={`fp-row fp-${row.result ?? row.status}`}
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
                  disabled={disabled || row.status !== "ready"}
                  onChange={(event) => updateRow(row.fieldId, { enabled: event.currentTarget.checked })}
                />
                <span>{label}</span>
              </label>
              {row.status === "ready" && <input
                class="fp-value"
                aria-label={`Value for ${label}`}
                aria-describedby={`status-${index}`}
                autoComplete="off"
                spellcheck={false}
                value={row.value}
                disabled={disabled}
                readOnly={Boolean(row.selectedOptionValue)}
                onInput={(event) => updateRow(row.fieldId, { value: event.currentTarget.value })}
              />}
              {row.warning && <p class="fp-warning">
                {row.warning === "too-long" ? "Too long for this field. Enter a shorter value on the page." : "Check the format before filling."}
              </p>}
              <div class="fp-meta">
                <select
                  aria-label={`Profile field for ${label}`}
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
            </article>
          );
        })}
      </div>
      <p ref={summary} tabIndex={-1} role="status" aria-live="polite" class={notice?.error ? "fp-message fp-error" : "fp-message"}>
        {notice?.message ?? guidance}
      </p>
      <footer class="fp-actions">
        <button type="button" onClick={props.onCancel}>Close</button>
        {corrections.length > 0 && (
          <button type="button" onClick={save} disabled={busy}>Save matches</button>
        )}
        <button class="fp-primary" type="button" onClick={fill} disabled={busy || !selected.length}>
          Fill ({selected.length})
        </button>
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
  .fp-header div { min-width: 0; }
  .fp-header p { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
  .fp-header button { flex-shrink: 0; }
  .fp-actions { flex-wrap: wrap; border-top: 1px solid #e5e7eb; border-bottom: 0; }
  h2 { font-size: 16px; margin: 0; font-weight: 700; }
  p { margin: 2px 0 0; color: #475569; font-size: 12px; }
  button, input, select {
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
  .fp-row { min-width: 0; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; display: grid; gap: 7px; }
  .fp-check { display: grid; grid-template-columns: 18px 1fr; gap: 6px; align-items: start; font-weight: 650; }
  .fp-check span { min-width: 0; overflow-wrap: anywhere; }
  .fp-value { width: 100%; box-sizing: border-box; padding: 7px 8px; }
  .fp-meta { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; }
  .fp-meta select { min-width: 0; width: 100%; padding: 6px 7px; }
  .fp-meta span { color: #4b5563; font-size: 12px; }
  :focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
  .fp-row:focus-within { border-color: #2563eb; }
  .fp-check input { margin: 2px; accent-color: #2563eb; }
  .fp-form-select { min-width: 0; display: grid; gap: 5px; font-weight: 650; }
  .fp-form-select select { min-width: 0; padding: 8px; }
  .fp-protected { display: flex; justify-content: space-between; gap: 8px; overflow-wrap: anywhere; background: #f8fafc; color: #475569; }
  .fp-protected span:last-child { text-align: right; }
  .fp-message { padding: 9px 12px; color: #1e40af; background: #eff6ff; margin: 0; }
  .fp-warning { color: #92400e; }
  .fp-ok .fp-meta span { color: #166534; }
  .fp-error { color: #991b1b; background: #fef2f2; }
  .fp-ok { border-color: #16a34a; }
  .fp-cleared, .fp-failed, .fp-invalid, .fp-detached { border-color: #dc2626; }
  .fp-mismatch, .fp-unresolved-option, .fp-low-confidence { border-color: #d97706; }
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
