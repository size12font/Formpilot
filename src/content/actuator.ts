import {
  ariaOptions,
  descriptorForFieldId,
  nativeOptions,
  radioOptions,
  resolveFieldElement
} from "./extractor";
import { domRootFor } from "./domRoots";
import { protectedInstructions } from "./labels";
import { consistentCountry } from "../shared/countries";
import { bestFuzzyOption, normalizeText } from "../shared/fuzzy";
import { protectedTextReason, safetyDecision } from "../shared/safety";
import type { FillPlanEntry } from "../shared/types";

export interface FillOptions {
  simulateTyping: boolean;
  frameVisible?: () => Promise<boolean>;
}

function assignNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string
): void {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(element, value);
}

function emitInput(element: HTMLElement, data: string): void {
  element.dispatchEvent(
    new InputEvent("input", { bubbles: true, inputType: "insertText", data })
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stillEmpty(element: HTMLElement, entry: FillPlanEntry): boolean {
  if (!element.isConnected) return false;
  const descriptor = descriptorForFieldId(entry.fieldId);
  return Boolean(descriptor && !descriptor.currentValue);
}

async function typeChars(
  element: HTMLInputElement | HTMLTextAreaElement,
  entry: FillPlanEntry,
  frameVisible: FillOptions["frameVisible"]
): Promise<boolean> {
  let prefix = "";
  const unchanged = () =>
    element.isConnected && element.value === prefix && Boolean(descriptorForFieldId(entry.fieldId));
  for (const char of entry.value) {
    // The previous input event or the delay can hide a frame between keys.
    if (prefix && frameVisible && !await frameVisible()) return false;
    if (!unchanged()) return false;
    const keydown = new KeyboardEvent("keydown", { key: char, bubbles: true, cancelable: true });
    if (!element.dispatchEvent(keydown) || !unchanged()) return false;
    const before = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: char
    });
    if (!element.dispatchEvent(before) || !unchanged()) return false;
    prefix += char;
    assignNativeValue(element, prefix);
    emitInput(element, char);
    element.dispatchEvent(new KeyboardEvent("keyup", { key: char, bubbles: true }));
    await wait(10);
  }
  return true;
}

async function fillText(
  element: HTMLElement,
  entry: FillPlanEntry,
  options: FillOptions
): Promise<boolean> {
  element.focus();
  // A focus handler can hide an iframe without changing its local layout.
  if (options.frameVisible && !await options.frameVisible()) return false;
  if (!stillEmpty(element, entry)) return false;
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    // Document-wide selectAll can edit another control if focus moved.
    if (element.getAttribute("contenteditable") !== "true" || element.querySelector(":not(br)")) return false;
    element.textContent = entry.value;
    emitInput(element, entry.value);
    element.blur();
    return true;
  }
  // Native date and number controls discard incomplete values such as "2"
  // in a date or a leading minus sign. Give them the complete value once.
  const textControl = element instanceof HTMLTextAreaElement ||
    ["text", "search", "tel", "url", "email"].includes(element.type);
  if (options.simulateTyping && textControl) {
    if (!await typeChars(element, entry, options.frameVisible)) return false;
  } else {
    assignNativeValue(element, entry.value);
    if (!element.value) return false;
    emitInput(element, element.value);
  }
  element.dispatchEvent(new Event("change", { bubbles: true }));
  element.blur();
  return true;
}

function choose<T extends HTMLElement>(
  entry: FillPlanEntry,
  options: Array<{ value: string; text: string; element: T }>
): T | undefined {
  // A reviewed option is binding. Never substitute a fuzzy alternative if
  // it disappeared or became disabled after the preview.
  const match = entry.selectedOptionValue !== undefined
    ? options.find((option) => option.value === entry.selectedOptionValue)
    : bestFuzzyOption(entry.value, options, 1)?.option;
  if (!match || options.filter((option) => option.value === match.value).length !== 1) return;
  if (entry.selectedOptionValue !== undefined) {
    if (entry.value !== (match.text || match.value)) return;
  } else {
    // A delayed menu wasn't available in the preview. A matching internal
    // value alone never justifies clicking a differently labelled option.
    if (normalizeText(entry.value) !== normalizeText(match.text)) return;
    if (/\.(country|passportIssuingCountry|nationality)$/.test(entry.profileKey) &&
        !consistentCountry(entry.value, match, document.documentElement.lang || "en")) return;
  }
  const signals = [match.text, match.value, match.element.getAttribute("aria-label")];
  if (protectedTextReason(signals.join(" | ")) || protectedInstructions(match.element)) return;
  return match.element;
}

function fillSelect(element: HTMLSelectElement, entry: FillPlanEntry): boolean {
  const match = choose(entry, nativeOptions(element));
  if (!match) return false;
  element.selectedIndex = match.index;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function waitForOption(element: HTMLElement, entry: FillPlanEntry): Promise<void> {
  // Async menus can start with unrelated rows and stream in more results.
  const ready = () => !element.isConnected || Boolean(choose(entry, ariaOptions(element)));
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (ready()) finish();
    });
    function finish() {
      clearTimeout(timeout);
      observer.disconnect();
      resolve();
    }
    const timeout = setTimeout(finish, 1500);
    observer.observe(domRootFor(element), {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "aria-controls", "aria-owns", "aria-busy", "aria-disabled", "aria-label", "data-value",
        "role", "id", "disabled", "hidden", "aria-hidden", "style", "class"
      ]
    });
  });
}

async function fillCombobox(element: HTMLElement, entry: FillPlanEntry, options: FillOptions): Promise<boolean> {
  if (element.getAttribute("aria-expanded") !== "true") element.click();
  await waitForOption(element, entry);
  if (options.frameVisible && !await options.frameVisible()) return false;
  if (!stillEmpty(element, entry)) return false;
  const option = choose(entry, ariaOptions(element));
  // Enter may submit the form. An unresolved menu always stays manual.
  if (!option) return false;
  option.click();
  return true;
}

export interface FillAttempt {
  fieldId: string;
  status: "filled" | "blocked" | "failed" | "unsupported";
  message?: string | undefined;
}

export async function fillEntry(
  entry: FillPlanEntry,
  options: FillOptions
): Promise<FillAttempt> {
  if (entry.status !== "ready") return { fieldId: entry.fieldId, status: "blocked" };
  const blocked: FillAttempt = {
    fieldId: entry.fieldId,
    status: "blocked",
    message: "The field or its options changed. Open a new preview."
  };
  if (options.frameVisible && !await options.frameVisible()) return blocked;
  const element = resolveFieldElement(entry.fieldId);
  const descriptor = descriptorForFieldId(entry.fieldId);
  if (!(element instanceof HTMLElement) || !descriptor) return blocked;
  if (entry.label !== undefined && entry.label !== descriptor.label) return blocked;
  if (entry.controlKind && entry.controlKind !== descriptor.controlKind) return blocked;
  const policy = safetyDecision(descriptor, entry.profileKey);
  if (policy.action !== "allow") {
    return { fieldId: entry.fieldId, status: "blocked", message: policy.reason };
  }

  let filled: boolean;
  if (descriptor.controlKind === "combobox") {
    filled = await fillCombobox(element, entry, options);
  } else if (element instanceof HTMLSelectElement) {
    filled = fillSelect(element, entry);
  } else if (descriptor.controlKind === "radio-group" || descriptor.controlKind === "listbox") {
    const choices = element instanceof HTMLInputElement ? radioOptions(element) : ariaOptions(element);
    const choice = choose(entry, choices);
    if (!choice) return blocked;
    choice.click();
    filled = true;
  } else if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
      descriptor.controlKind === "contenteditable") {
    filled = await fillText(element, entry, options);
  } else {
    return { fieldId: entry.fieldId, status: "unsupported" };
  }
  return filled ? { fieldId: entry.fieldId, status: "filled" } : blocked;
}

export async function fillEntries(
  entries: FillPlanEntry[],
  options: FillOptions
): Promise<FillAttempt[]> {
  const attempts: FillAttempt[] = [];
  for (const entry of entries) {
    try {
      attempts.push(await fillEntry(entry, options));
    } catch (error) {
      attempts.push({
        fieldId: entry.fieldId,
        status: "failed",
        message: error instanceof Error ? error.message : String(error)
      });
    }
    await wait(50);
  }
  await wait(300);
  return attempts;
}
