export type DomRoot = Document | ShadowRoot;

let shadowRootCounter = 0;
const shadowRootIds = new WeakMap<ShadowRoot, string>();

export function domRootFor(element: Element): DomRoot {
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root : document;
}

export function domRootScope(root: DomRoot): string {
  if (root instanceof Document) return "";
  const existing = shadowRootIds.get(root);
  if (existing) return existing;
  shadowRootCounter += 1;
  const next = `shadow-${shadowRootCounter}:`;
  shadowRootIds.set(root, next);
  return next;
}

export function openOrClosedShadowRoot(element: Element): ShadowRoot | null {
  if (element.shadowRoot) return element.shadowRoot;
  if (!(element instanceof HTMLElement)) return null;
  try {
    return typeof chrome !== "undefined"
      ? chrome.dom?.openOrClosedShadowRoot(element) ?? null
      : null;
  } catch {
    return null;
  }
}

export function collectDomRoots(
  root: DomRoot = document,
  includeShadowHost: (element: Element) => boolean = () => true
): DomRoot[] {
  const roots: DomRoot[] = [];
  const seen = new Set<DomRoot>();

  const visit = (current: DomRoot): void => {
    if (seen.has(current)) return;
    seen.add(current);
    roots.push(current);
    current.querySelectorAll("*").forEach((element) => {
      if (!includeShadowHost(element)) return;
      const shadowRoot = openOrClosedShadowRoot(element);
      if (shadowRoot) visit(shadowRoot);
    });
  };

  visit(root);
  return roots;
}

// A native modal makes the rest of its document inert. Follow focus through
// shadow hosts to find the innermost dialog, even inside a closed component.
export function activeModal(): HTMLDialogElement | null {
  let root: DomRoot | null = document;
  let modal: HTMLDialogElement | null = null;
  while (root) {
    const focused: Element | null = root.activeElement;
    modal = focused?.closest<HTMLDialogElement>("dialog:modal") ??
      root.querySelector<HTMLDialogElement>("dialog:modal") ?? modal;
    root = focused ? openOrClosedShadowRoot(focused) : null;
  }
  return modal;
}
