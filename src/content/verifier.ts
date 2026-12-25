import { ariaSelection, chosenComboboxValue, radioGroupElements, radioLabel, resolveFieldElement } from "./extractor";
import { domRootFor } from "./domRoots";
import type {
  FillPlanEntry,
  VerifyCheckpoint,
  VerifyResult
} from "../shared/types";

interface Checkpoint extends VerifyCheckpoint {
  optionLabel?: string;
  optionValue?: string;
}

function readValue(element: Element, kind: FillPlanEntry["controlKind"]): Pick<Checkpoint, "actual" | "optionLabel" | "optionValue"> {
  if (kind === "combobox") {
    const selection = ariaSelection(element);
    // Menus often disappear after a click. Check whichever evidence remains
    // without confusing an opaque option ID with the displayed answer.
    const label = selection?.text ?? element.getAttribute("aria-valuetext");
    const id = selection?.text !== undefined ? selection.value : element.getAttribute("data-value");
    const displayed = !element.querySelector("[role='option']") && element.textContent?.trim();
    const actual = element instanceof HTMLInputElement ? element.value : displayed || label || "";
    return { actual, ...(label !== null && { optionLabel: label }), ...(id !== null && { optionValue: id }) };
  }
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox") return { actual: element.checked ? element.value || "true" : "" };
    if (element.type === "radio") {
      const checked = radioGroupElements(element).find((radio) => radio.checked);
      return checked ? { actual: checked.value, optionLabel: radioLabel(checked) } : { actual: "" };
    }
    return { actual: element.value };
  }
  if (element instanceof HTMLSelectElement) {
    return { actual: element.value, optionLabel: element.options[element.selectedIndex]?.label.trim() || element.value };
  }
  if (element instanceof HTMLTextAreaElement) return { actual: element.value };
  if (element instanceof HTMLElement && element.getAttribute("contenteditable") === "true") {
    return { actual: element.textContent?.trim() ?? "" };
  }
  const selected = ariaSelection(element);
  return {
    actual: selected?.value ?? "",
    ...(selected?.text !== undefined && { optionLabel: selected.text || selected.value })
  };
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function semanticallyEqual(entry: FillPlanEntry, { actual, optionLabel, optionValue }: Checkpoint): boolean {
  // Replacing the options can reuse an ID for a different answer.
  if (entry.selectedOptionValue !== undefined) {
    return actual === entry.selectedOptionValue && optionLabel === entry.value;
  }
  if (entry.controlKind === "combobox") {
    const chosen = chosenComboboxValue(entry.fieldId);
    if (chosen !== undefined && optionValue !== undefined && chosen !== optionValue) return false;
    if (optionLabel !== undefined && normalizeText(optionLabel) !== normalizeText(entry.value)) return false;
  }
  if (/[\r\n]/.test(entry.value) || /[\r\n]/.test(actual)) {
    return actual.replace(/\r\n?/g, "\n") === entry.value.replace(/\r\n?/g, "\n");
  }
  if (entry.transform.startsWith("phone:")) {
    const digits = entry.value.replace(/\D/g, "");
    return Boolean(digits) && actual.replace(/\D/g, "") === digits;
  }
  return normalizeText(actual) === normalizeText(entry.value);
}

function errorText(element: Element): string | undefined {
  const root = domRootFor(element);
  const ids = [element.getAttribute("aria-errormessage"), element.getAttribute("aria-describedby")]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split(/\s+/));
  const text = ids
    .map((id) => root.getElementById(id)?.textContent?.trim())
    .filter((value): value is string => Boolean(value))
    .join(" ");
  return text || undefined;
}

function validity(element: Element): { valid: boolean; errorText?: string | undefined } {
  const nativeValid =
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
      ? element.validity.valid
      : true;
  const ariaInvalid = element.getAttribute("aria-invalid");
  const valid = nativeValid && ariaInvalid !== "true" && ariaInvalid !== "grammar" && ariaInvalid !== "spelling";
  // aria-describedby often points to permanent help text.
  const error = valid ? undefined : errorText(element);
  return { valid, ...(error ? { errorText: error } : {}) };
}

function checkpoint(entry: FillPlanEntry, phase: VerifyCheckpoint["phase"]): Checkpoint {
  const element = resolveFieldElement(entry.fieldId);
  if (!element?.isConnected) {
    return { phase, actual: "", connected: false, valid: false };
  }
  const value = readValue(element, entry.controlKind);
  const state = validity(element);
  return {
    phase,
    ...value,
    connected: true,
    valid: state.valid,
    ...(state.errorText ? { errorText: state.errorText } : {})
  };
}

function resultFromCheckpoint(
  entry: FillPlanEntry,
  current: Checkpoint,
  checkpoints?: VerifyCheckpoint[]
): VerifyResult {
  const expected = entry.selectedOptionValue ?? entry.value;
  if (!current.connected) {
    return {
      fieldId: entry.fieldId,
      status: "detached",
      expected,
      actual: "",
      message: "field detached",
      ...(checkpoints ? { checkpoints } : {})
    };
  }
  if (!current.valid || current.errorText) {
    return {
      fieldId: entry.fieldId,
      status: "invalid",
      expected,
      actual: current.actual,
      message: current.errorText ?? "browser validity failed",
      ...(checkpoints ? { checkpoints } : {})
    };
  }
  if (semanticallyEqual(entry, current)) {
    return {
      fieldId: entry.fieldId,
      status: "ok",
      expected,
      actual: current.actual,
      ...(checkpoints ? { checkpoints } : {})
    };
  }
  return {
    fieldId: entry.fieldId,
    status: current.actual.trim() === "" ? "cleared" : "mismatch",
    expected,
    actual: current.actual,
    ...(checkpoints ? { checkpoints } : {})
  };
}

export function verifyEntries(entries: FillPlanEntry[]): VerifyResult[] {
  return entries
    .filter((entry) => entry.status === "ready")
    .map((entry) => resultFromCheckpoint(entry, checkpoint(entry, "immediate")));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function verifyEntriesLifecycle(
  entries: FillPlanEntry[],
  options: { settleMs?: number; retentionMs?: number } = {}
): Promise<VerifyResult[]> {
  const ready = entries.filter((entry) => entry.status === "ready");
  const histories = new Map<string, Checkpoint[]>();
  ready.forEach((entry) => histories.set(entry.fieldId, [checkpoint(entry, "immediate")]));
  await wait(options.settleMs ?? 300);
  ready.forEach((entry) => histories.get(entry.fieldId)?.push(checkpoint(entry, "settled")));
  await wait(options.retentionMs ?? 2000);
  ready.forEach((entry) => histories.get(entry.fieldId)?.push(checkpoint(entry, "retained")));

  return ready.map((entry) => {
    const checkpoints = histories.get(entry.fieldId) ?? [];
    const retained = checkpoints.at(-1) ?? checkpoint(entry, "retained");
    return resultFromCheckpoint(entry, retained, checkpoints);
  });
}
