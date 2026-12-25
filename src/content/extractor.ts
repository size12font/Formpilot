import { elementText, nearestSectionHeading, nearestText, prepareTextIndex, protectedInstructions, resolveLabel } from "./labels";
import { activeModal, collectDomRoots, domRootFor, domRootScope, type DomRoot } from "./domRoots";
import { protectedTextReason } from "../shared/safety";
import type {
  ControlKind,
  FieldDescriptor,
  FieldLocator,
  FrameRef,
  FormRef
} from "../shared/types";

const CANDIDATE_SELECTOR = [
  "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='image']):not([type='reset'])",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[role='combobox']",
  "[role='listbox']",
  "[role='radiogroup']",
  "[role='checkbox']",
  "[role='textbox']"
].join(",");

function isPlaceholderOption(option: HTMLOptionElement): boolean {
  // An optional select can use an empty value for a real answer, such as
  // “Prefer not to say”. Only an actual prompt is safe to replace.
  if (isPlaceholderText(option.label)) return true;
  if (option.value.trim()) return false;
  const select = option.parentElement;
  return option.disabled || option.hidden ||
    (select instanceof HTMLSelectElement && select.required && select.size <= 1 && option.index === 0);
}

function isPlaceholderText(value: string): boolean {
  const text = value.trim().replace(/^[\s–—-]+|[\s.…:–—-]+$/g, "").trim();
  return !text || /^(?:bitte ausw[äa]hlen|selecione|seleccione|s[ée]lectionnez)$/i.test(text) ||
    /^(?:please\s+)?(?:choose|select)(?:\s+(?:(?:a|an|your|the)\s+)?(?:option|country|state|region|one))?$/i.test(text);
}

const DEFAULT_FRAME: FrameRef = {
  frameId: 0,
  documentId: "local-document",
  origin: "null",
  isTop: true
};

const seenCandidates = new WeakSet<Element>();
let idCounter = 0;
export const elementByFieldId = new Map<string, Element>();
const snapshotByFieldId = new Map<string, {
  descriptor: FieldDescriptor;
  owner: Element | null;
  menuId: string | null;
  chosenValue?: string;
}>();

function composedParent(element: Element): Element | null {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

function safetySignals(element: Element): string[] {
  const signals: string[] = [];
  const modal = activeModal();
  let insideModal = !modal;
  const rect = element.getBoundingClientRect();
  let { left, top, right, bottom } = rect;
  // closest() stops at a shadow root and opacity isn't inherited. Check the
  // rendered chain, including slots and shadow hosts, before every write.
  for (let node: Element | null = element; node; node = composedParent(node)) {
    if (node === modal) insideModal = true;
    if (node.matches("[hidden],[aria-hidden='true' i],[inert],[aria-disabled='true' i]")) {
      return ["hidden-ancestor"];
    }
    const style = getComputedStyle(node);
    if (["hidden", "collapse"].includes(style.visibility) || style.display === "none" || style.contentVisibility === "hidden") {
      return ["hidden-style"];
    }
    if (Number.parseFloat(style.opacity || "1") <= 0.01) return ["opacity-zero"];
    if (style.clip === "rect(0px, 0px, 0px, 0px)" || style.clipPath === "inset(50%)") {
      return ["clipped"];
    }
    // A collapsed wrapper can leave a full-size rectangle on its child.
    // Scrollable panes remain reachable, and a modal escapes its ancestors.
    if (node === element || style.display === "contents" || (modal && insideModal && node !== modal)) continue;
    const clipX = style.overflowX === "hidden" || style.overflowX === "clip";
    const clipY = style.overflowY === "hidden" || style.overflowY === "clip";
    if (clipX || clipY) {
      const bounds = node.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (clipY) {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
  }
  if (!insideModal) return ["inert"];
  // Rendered controls below the fold remain actionable. Negative document
  // coordinates and horizontally displaced controls can still be honeypots.
  if (rect.right + scrollX < 0 || rect.bottom + scrollY < 0 || rect.left > innerWidth) {
    signals.push("offscreen");
  }
  if (right - left <= 1 || bottom - top <= 1 || element.getClientRects().length === 0) {
    signals.push("zero-area");
  }
  return signals.length === 0 ? ["visible"] : signals;
}

export function isVisible(element: Element): boolean {
  return safetySignals(element).every((signal) => signal === "visible");
}

function isInteractable(element: Element): boolean {
  if (element.matches(":disabled,[aria-readonly='true' i]")) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return !element.readOnly;
  }
  return true;
}

function safeActivation(element: HTMLElement): boolean {
  // A role never suppresses native submission, reset, or navigation.
  const button = element.closest("button");
  if (button?.form && button.type !== "button") return false;
  if (element.closest("a[href],area[href],input:is([type='submit'],[type='reset'],[type='image'],[type='file'])")) return false;
  const label = element.closest("label");
  return !label || !label.control || label.control === element;
}

function controlKind(element: Element): ControlKind {
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox") return "checkbox";
    if (element.type === "radio") return "radio-group";
    if (element.type === "number") return "number";
    if (["file", "hidden", "button", "image", "submit", "reset"].includes(element.type)) return "unsupported";
    if (element.getAttribute("role") === "combobox") return safeActivation(element) ? "combobox" : "unsupported";
    return "text";
  }
  if (element instanceof HTMLTextAreaElement) return "textarea";
  if (element instanceof HTMLSelectElement) {
    return element.multiple ? "unsupported" : "native-select";
  }
  if (element.getAttribute("contenteditable") === "true") return "contenteditable";
  if (element instanceof HTMLElement && !safeActivation(element)) return "unsupported";
  const role = element.getAttribute("role");
  if (role === "combobox") return "combobox";
  if (role === "listbox") return element.getAttribute("aria-multiselectable") === "true" ? "unsupported" : "listbox";
  if (role === "radiogroup") return "radio-group";
  if (role === "checkbox") return "checkbox";
  return "unsupported";
}

// Only presence matters to the mapper. Never send the contents of a prefilled
// input (including credentials) to the background worker or its session cache.
function hasValue(element: Element): boolean {
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox") return element.checked;
    if (element.type === "radio") return radioGroupElements(element).some((radio) => radio.checked);
    // Incomplete date/number edits can be visible with an empty DOM value.
    if (element.value || element.validity.badInput) return true;
  }
  if (element instanceof HTMLSelectElement) {
    const selected = element.options[element.selectedIndex];
    return Boolean(selected && !isPlaceholderOption(selected));
  }
  if (element instanceof HTMLTextAreaElement) return Boolean(element.value);
  if (element.getAttribute("contenteditable") === "true") return Boolean(element.textContent?.trim());
  return Boolean(ariaSelection(element));
}

export function radioGroupElements(element: HTMLInputElement): HTMLInputElement[] {
  if (!element.name) return [element];
  // A form-associated radio may live outside its form, and an unowned radio
  // must not join a named group inside a form.
  return Array.from(domRootFor(element).querySelectorAll<HTMLInputElement>('input[type="radio"]'))
    .filter((radio) => radio.name === element.name && radio.form === element.form);
}

export function nativeOptions(element: HTMLSelectElement) {
  return Array.from(element.options).filter((option) =>
    option.value.trim() && !option.disabled &&
    !option.closest("optgroup[disabled],[hidden],[inert],[aria-disabled='true' i],[aria-hidden='true' i]") &&
    !isPlaceholderOption(option)
  ).map((option) => ({ value: option.value, text: option.label.trim(), element: option }));
}

export function radioLabel(radio: HTMLInputElement): string {
  return resolveLabel(radio, domRootFor(radio), "").label || radio.value;
}

export function radioOptions(element: HTMLInputElement) {
  return radioGroupElements(element)
    .filter((radio) => isInteractable(radio) && isVisible(radio) && safeActivation(radio))
    .map((radio) => ({
      value: radio.value,
      text: radioLabel(radio),
      element: radio
    }));
}

function menuId(element: Element): string | null {
  return element.matches("[role='combobox']")
    ? element.getAttribute("aria-controls") || element.getAttribute("aria-owns")
    : null;
}

function optionRoot(element: Element): Element | null {
  const id = menuId(element);
  if (!id) return element;
  const root = domRootFor(element);
  const owner = root.getElementById(id);
  if (!owner?.matches("[role='listbox']:not([aria-multiselectable='true' i])")) return null;
  // Many menus are portalled outside the form. They may be unowned, but
  // cannot belong to a different form or have another possible controller.
  const form = owner.closest("form,[role='form']");
  if (form && form !== formOwner(element)) return null;
  if (Array.from(root.querySelectorAll("[role='combobox']")).some((other) =>
    other !== element && menuId(other) === id
  )) return null;
  if (Array.from(root.querySelectorAll("[id]")).some((other) => other !== owner && other.id === id)) return null;
  return owner;
}

function ownedOptions(element: Element): HTMLElement[] {
  const owner = optionRoot(element);
  if (!owner) return [];
  const selector = element.matches("[role='radiogroup']") ? "[role='radio']" : "[role='option']";
  return Array.from(owner.querySelectorAll<HTMLElement>(selector)).filter((option) =>
    option.closest("[role='radiogroup'],[role='listbox'],[role='combobox']") === owner
  );
}

function ariaOptionValue(option: HTMLElement): string {
  return option.getAttribute("data-value") || option.getAttribute("aria-label") || option.textContent?.trim() || "";
}

// Delayed menus have no option ID at preview time. Keep the ID we clicked
// in this document only, with the same lifetime as its extracted field.
export function rememberComboboxChoice(fieldId: string, option: HTMLElement): void {
  const snapshot = snapshotByFieldId.get(fieldId);
  if (snapshot) snapshot.chosenValue = ariaOptionValue(option);
}

export function chosenComboboxValue(fieldId: string): string | undefined {
  return snapshotByFieldId.get(fieldId)?.chosenValue;
}

function ariaOptionText(option: HTMLElement): string {
  return option.textContent?.trim() || option.getAttribute("aria-label") || "";
}

export function ariaSelection(element: Element): { value: string; text?: string } | undefined {
  if (element.matches("[role='radiogroup'],[role='listbox'],[role='combobox']")) {
    const selected = ownedOptions(element).find((option) =>
      option.matches("[aria-selected='true' i],[aria-checked='true' i]")
    );
    if (selected) return { value: ariaOptionValue(selected), text: ariaOptionText(selected) };
  }
  const value = element.getAttribute("data-value") || element.getAttribute("aria-valuetext");
  if (value) return { value };
  // A select-only combobox may render the current value as plain button text.
  if (element.matches("[role='combobox']:not(input)") && !element.querySelector("[role='option']")) {
    const text = element.textContent?.trim();
    if (text && !isPlaceholderText(text) && text !== element.getAttribute("aria-label")) return { value: text };
  }
  return undefined;
}

export function ariaOptions(element: HTMLElement) {
  return ownedOptions(element)
    .filter((option) =>
      !option.closest("[aria-busy='true' i]") &&
      !option.matches("input,select,textarea,[contenteditable],[role='textbox']") &&
      !option.querySelector("input,select,textarea,[contenteditable],[role='textbox']") &&
      isInteractable(option) && isVisible(option) && safeActivation(option)
    )
    .map((option) => ({
      value: ariaOptionValue(option),
      text: ariaOptionText(option),
      element: option
    }));
}

function optionsFor(element: Element) {
  if (element instanceof HTMLSelectElement) return nativeOptions(element);
  if (element instanceof HTMLInputElement && element.type === "radio") return radioOptions(element);
  if (element instanceof HTMLElement && element.matches("[role='radiogroup'],[role='listbox']")) {
    return ariaOptions(element);
  }
}

// "Yes" alone may look safe. A sibling or group label can reveal a consent
// question, including when the site repopulates the menu after the preview.
export function protectedOptionReason(options: Array<{ value: string; text: string; element: HTMLElement }>) {
  // A portalled menu can have its own accessible name and instructions.
  const menu = options[0]?.element.closest("[role='listbox']");
  if (menu) {
    const reason = protectedInstructions(menu) ||
      protectedTextReason(resolveLabel(menu, domRootFor(menu), "").label ?? "");
    if (reason) return reason;
  }
  for (const { value, text, element } of options) {
    const reason = protectedInstructions(element) || protectedTextReason([
      text, value, element.getAttribute("aria-label"), element.closest("optgroup")?.label
    ].join(" | "));
    if (reason) return reason;
  }
}

function formOwner(element: Element): Element | null {
  const native =
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLButtonElement
      ? element.form
      : element.closest("form");
  return native ?? element.closest("[role='form']") ?? element.closest("fieldset") ??
    element.closest("section,main,article");
}

// The same ID or position can be reused by a different form between steps.
// This token only identifies a live owner within its Chrome document.
const ownerIds = new WeakMap<Element, number>();
let nextOwnerId = 0;

function formRef(element: Element): FormRef {
  const root = domRootFor(element);
  const scope = domRootScope(root);
  const owner = formOwner(element);
  if (!owner) return { key: `${scope}document`, kind: "document", instance: 0, label: document.title || "Page" };
  if (owner.matches("form")) return ownerRef(owner, "form", root.querySelectorAll("form"), scope);
  if (owner.matches("[role='form']")) return ownerRef(owner, "role-form", root.querySelectorAll("[role='form']"), scope);
  if (owner.matches("fieldset")) return ownerRef(owner, "fieldset", root.querySelectorAll("fieldset"), scope);
  return ownerRef(owner, "section", root.querySelectorAll("section,main,article"), scope);
}

function ownerRef(
  owner: Element,
  kind: FormRef["kind"],
  owners: NodeListOf<Element>,
  scope: string
): FormRef {
  const siblings = Array.from(owners);
  const index = siblings.indexOf(owner);
  // A form control named "id" can mask form.id with an HTMLInputElement.
  // Use the attribute so unrelated forms never share its string conversion.
  const nameOf = (node: Element) => node.getAttribute("id") || node.getAttribute("name");
  const name = nameOf(owner);
  const duplicate = name && siblings.some((other) => other !== owner && nameOf(other) === name);
  if (!ownerIds.has(owner)) ownerIds.set(owner, ++nextOwnerId);
  const label =
    owner.getAttribute("aria-label") ||
    (owner.getAttribute("aria-labelledby")
      ? elementText(domRootFor(owner).getElementById(owner.getAttribute("aria-labelledby")!))
      : undefined) ||
    elementText(owner.querySelector("legend,h1,h2,h3"));
  return {
    key: `${scope}${kind}:${name && !duplicate && !/^\d+$/.test(name) ? name : Math.max(index, 0)}`,
    instance: ownerIds.get(owner),
    kind,
    ...(label ? { label } : {})
  };
}

function extractionRoots(): DomRoot[] {
  return collectDomRoots(
    document,
    (host) => !host.matches("[data-formpilot-overlay='true']")
  );
}

function candidateElements(): Element[] {
  return extractionRoots().flatMap((root) => Array.from(root.querySelectorAll(CANDIDATE_SELECTOR)));
}

function fieldType(element: Element): string | undefined {
  return element instanceof HTMLInputElement ? element.type : element.getAttribute("type") || undefined;
}

function locatorMatches(element: Element, locator: FieldLocator): boolean {
  return element.tagName.toLowerCase() === locator.tag &&
    (element.id || undefined) === locator.domId &&
    (element.getAttribute("name") || undefined) === locator.name &&
    fieldType(element) === locator.type &&
    formRef(element).key === locator.formKey;
}

export function resolveFieldElement(fieldId: string): Element | null {
  const snapshot = snapshotByFieldId.get(fieldId);
  let element = elementByFieldId.get(fieldId);
  const descriptor = snapshot?.descriptor;
  const locator = descriptor?.ref?.locator;
  if (!snapshot || !descriptor || !locator) return element?.isConnected ? element : null;
  if (element?.isConnected) {
    if (!locatorMatches(element, locator)) return null;
  } else {
    // A replacement needs a stable key, the original form owner and a unique
    // match. A sibling or inactive step from the scan is never a replacement.
    if (!locator.domId && !locator.name) return null;
    const matches = candidateElements().filter((candidate) => locatorMatches(candidate, locator));
    element = matches[0];
    if (!element || matches.length !== 1 || seenCandidates.has(element)) return null;
  }
  // A wizard can reuse the exact same DOM node for a different question.
  const { label, inferredLabel } = resolveLabel(element, domRootFor(element));
  if (
    formOwner(element) !== snapshot.owner ||
    controlKind(element) !== descriptor.controlKind ||
    ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
      element.maxLength !== (descriptor.maxLength ?? -1)) ||
    (element.getAttribute("autocomplete") || undefined) !== descriptor.autocomplete ||
    (element.getAttribute("placeholder") || undefined) !== descriptor.placeholder ||
    label !== descriptor.label || inferredLabel !== descriptor.inferredLabel ||
    nearestSectionHeading(element) !== descriptor.sectionHeading
  ) return null;
  return element;
}

export function descriptorForFieldId(fieldId: string): FieldDescriptor | null {
  const snapshot = snapshotByFieldId.get(fieldId);
  const element = resolveFieldElement(fieldId);
  if (!snapshot || !element || !isInteractable(element) || !isVisible(element)) return null;
  if (protectedInstructions(element)) return null;
  if (snapshot.menuId && menuId(element) !== snapshot.menuId) return null;
  return { ...snapshot.descriptor, currentValue: hasValue(element) ? "prefilled" : undefined };
}

function descriptorFor(
  element: Element,
  root: Document | ShadowRoot,
  frame: FrameRef,
  occurrence: number,
  textIndex: ReturnType<typeof prepareTextIndex>
): FieldDescriptor | null {
  if (!isVisible(element) || !isInteractable(element)) return null;
  const form = formRef(element);
  const input = element instanceof HTMLInputElement ? element : null;
  const textarea = element instanceof HTMLTextAreaElement ? element : null;
  const select = element instanceof HTMLSelectElement ? element : null;
  // A fresh scan invalidates the previous preview, even on reused wizard nodes.
  const localId = `fp-${++idCounter}`;
  const id = `${frame.documentId}:${localId}`;
  const rect = element.getBoundingClientRect();
  const type = fieldType(element);
  const name = input?.name || select?.name || textarea?.name || element.getAttribute("name") || undefined;
  const locator: FieldLocator = {
    tag: element.tagName.toLowerCase(),
    formKey: form.key,
    occurrence,
    ...(element.id ? { domId: element.id } : {}),
    ...(name ? { name } : {}),
    ...(type ? { type } : {})
  };
  const options = optionsFor(element);
  const nearbyText = nearestText(element, textIndex);
  const protection = protectedInstructions(element) || (options && protectedOptionReason(options));
  const descriptor: FieldDescriptor = {
    id,
    frameId: frame.frameId,
    ref: {
      frameId: frame.frameId,
      documentId: frame.documentId,
      localId,
      formKey: form.key,
      occurrence,
      locator
    },
    form,
    formKey: form.key,
    occurrence,
    controlKind: controlKind(element),
    safetySignals: protection ? ["visible", protection] : ["visible"],
    tag: element.tagName.toLowerCase(),
    ...resolveLabel(element, root, nearbyText),
    nearbyText,
    sectionHeading: nearestSectionHeading(element),
    bbox: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    ...(type ? { type } : {}),
    ...(name ? { name } : {}),
    ...(element.id ? { domId: element.id } : {}),
    ...(element.getAttribute("autocomplete") ? { autocomplete: element.getAttribute("autocomplete")! } : {}),
    ...(element.getAttribute("placeholder") ? { placeholder: element.getAttribute("placeholder")! } : {}),
    ...((input?.maxLength ?? textarea?.maxLength ?? -1) >= 0
      ? { maxLength: input?.maxLength ?? textarea!.maxLength }
      : {}),
    ...((input?.minLength ?? textarea?.minLength ?? -1) > 0
      ? { minLength: input?.minLength ?? textarea!.minLength }
      : {}),
    ...(input?.min ? { min: input.min } : {}),
    ...(input?.max ? { max: input.max } : {}),
    ...(input?.step ? { step: input.step } : {}),
    ...(element.getAttribute("inputmode") ? { inputMode: element.getAttribute("inputmode")! } : {}),
    ...(element.getAttribute("aria-required") === "true" ? { ariaRequired: true } : {}),
    ...(input?.required || select?.required || textarea?.required ? { required: true } : {}),
    ...(input?.pattern ? { pattern: input.pattern } : {}),
    ...(options ? { options: options.map(({ value, text }) => ({ value, text })) } : {}),
    ...(hasValue(element) ? { currentValue: "prefilled" } : {})
  };
  elementByFieldId.set(id, element);
  elementByFieldId.set(localId, element);
  const snapshot = { descriptor, owner: formOwner(element), menuId: menuId(element) };
  snapshotByFieldId.set(id, snapshot);
  snapshotByFieldId.set(localId, snapshot);
  return descriptor;
}

export function clearExtractedFields(): void {
  elementByFieldId.clear();
  snapshotByFieldId.clear();
}

export function extractFields(frame: FrameRef = DEFAULT_FRAME): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  clearExtractedFields();
  const roots = extractionRoots();
  const seenRadioGroups = new Set<string>();
  const occurrences = new Map<string, number>();

  for (const root of roots) {
    const textIndex = prepareTextIndex(root);
    const ownedMenus = new Set(Array.from(root.querySelectorAll("[role='combobox']"), menuId));
    root.querySelectorAll(CANDIDATE_SELECTOR).forEach((element) => {
      seenCandidates.add(element);
      if (element.id && element.matches("[role='listbox']") && ownedMenus.has(element.id)) return;
      let groupKey: string | undefined;
      if (element instanceof HTMLInputElement && element.type === "radio" && element.name) {
        groupKey = `${element.form ? formRef(element).key : domRootScope(root)}:${element.name}`;
        if (seenRadioGroups.has(groupKey)) return;
      }
      const form = formRef(element);
      const fingerprint = [
        form.key,
        element.tagName.toLowerCase(),
        element.getAttribute("type") ?? "",
        element.getAttribute("name") ?? "",
        element.id
      ].join("~");
      const occurrence = occurrences.get(fingerprint) ?? 0;
      occurrences.set(fingerprint, occurrence + 1);
      const descriptor = descriptorFor(element, root, frame, occurrence, textIndex);
      if (descriptor) {
        if (groupKey) seenRadioGroups.add(groupKey);
        fields.push(descriptor);
      }
    });
  }
  return fields;
}
