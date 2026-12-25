import { domRootFor, type DomRoot } from "./domRoots";
import { protectedTextReason } from "../shared/safety";

function cleanText(value: string | null | undefined, limit = 160): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
}

// Editable contents must not become labels or context for nearby fields.
const CONTROL_TEXT = "input,select,textarea,button,[contenteditable],[role='textbox'],[role='combobox'],[role='listbox']";

export function elementText(element: Element | null): string {
  if (!element || element.closest(CONTROL_TEXT)) return "";
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll(CONTROL_TEXT).forEach((node) => node.remove());
  return cleanText(clone.textContent);
}

interface IndexedText {
  text: string;
  parent: HTMLElement;
  rect: DOMRect;
}

// Share layout reads only within a single scan of a single root. A later
// wizard step can replace nearby text without touching the input itself.
export function prepareTextIndex(root: DomRoot): IndexedText[] {
  const next: IndexedText[] = [];
  const target = root instanceof Document ? root.body : root;
  if (!target) return next;
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const text = cleanText(node.textContent, 80);
    const parent = node.parentElement;
    if (text && parent && !parent.closest(CONTROL_TEXT) && parent.getClientRects().length > 0) {
      next.push({ text, parent, rect: parent.getBoundingClientRect() });
    }
    node = walker.nextNode();
  }
  return next;
}

function textByIds(ids: string, root: Document | ShadowRoot): string {
  const elements: Element[] = [];
  ids.split(/\s+/).forEach((id) => {
    const element = root.getElementById(id);
    if (element) elements.push(element);
  });
  return elements.map(elementText).filter(Boolean).join(" ");
}

// Instructions can be visually hidden, or appear only when a control gets
// focus. Check them locally without copying help or error text into the plan.
export function protectedInstructions(element: Element) {
  const ids = element.getAttribute("aria-describedby");
  return protectedTextReason([
    element.getAttribute("title"),
    element.getAttribute("aria-description"),
    ids && textByIds(ids, domRootFor(element))
  ].filter(Boolean).join(" | "));
}

function nativeLabels(element: Element, root: DomRoot): string[] {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement || element instanceof HTMLButtonElement) {
    return Array.from(element.labels ?? [], elementText);
  }
  // Custom controls may use label[for] without a native labels collection.
  const labels = [elementText(element.closest("label"))];
  if (element.id) {
    root.querySelectorAll<HTMLLabelElement>("label[for]").forEach((label) => {
      if (label.htmlFor === element.id) labels.push(elementText(label));
    });
  }
  return labels;
}

export function resolveLabel(
  element: Element,
  root: DomRoot,
  nearbyText?: string
): { label: string | null; inferredLabel?: true } {
  const native = nativeLabels(element, root);
  const labelledBy = element.getAttribute("aria-labelledby");
  const referenced = labelledBy ? cleanText(textByIds(labelledBy, root)) : "";
  const aria = cleanText(element.getAttribute("aria-label"));
  // A visible label must not mask a conflicting accessible name, or vice versa.
  const labels = [...new Set([...native, referenced, aria].filter(Boolean))];
  if (labels.length) return { label: labels.join(" / ") };

  const hint = cleanText(element.getAttribute("placeholder")) || cleanText(element.getAttribute("title"));
  if (hint) return { label: hint };

  const nearby = nearbyText ?? nearestText(element);
  return nearby ? { label: nearby, inferredLabel: true } : { label: null };
}

export function nearestText(element: Element, index = prepareTextIndex(domRootFor(element))): string {
  const rect = element.getBoundingClientRect();
  let best: { text: string; distance: number } | null = null;

  for (const candidate of index) {
    const { text, parent, rect: labelRect } = candidate;
    if (!element.contains(parent)) {
      const dx =
        labelRect.right <= rect.left
          ? rect.left - labelRect.right
          : labelRect.left >= rect.right
            ? labelRect.left - rect.right
            : 0;
      const dy =
        labelRect.bottom <= rect.top
          ? rect.top - labelRect.bottom
          : labelRect.top >= rect.bottom
            ? labelRect.top - rect.bottom
            : 0;
      const sameRow = Math.abs(labelRect.top - rect.top) < Math.max(rect.height, 24);
      const distance = Math.sqrt(dx * dx + dy * dy) - (sameRow ? 40 : 0);
      if (distance <= 200 && (!best || distance < best.distance)) {
        best = { text, distance };
      }
    }
  }

  return best?.text ?? "";
}

export function nearestSectionHeading(element: Element): string | null {
  let current: Element | null = element;
  while (current) {
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (/^(h[1-6]|legend)$/i.test(sibling.tagName)) {
        const text = elementText(sibling).slice(0, 60);
        if (text) return text;
      }
      sibling = sibling.previousElementSibling;
    }
    current = current.parentElement;
  }
  return null;
}
