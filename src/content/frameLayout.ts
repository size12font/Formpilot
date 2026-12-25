import type { FrameLayout } from "../shared/types";
import { collectDomRoots } from "./domRoots";
import { isVisible } from "./extractor";

function childIndex(parent: Window, child: Window | null): number {
  for (let index = 0; index < parent.length; index++) {
    if (parent[index] === child) return index;
  }
  return -1;
}

// Cross-origin frames cannot read their host element. Each parent checks its
// own hosts. Window identity and numeric child indices work across origins.
export function frameLayout(): FrameLayout | null {
  const path: number[] = [];
  let current: Window = window;
  while (current !== window.top) {
    const parent = current.parent;
    const index = childIndex(parent, current);
    if (index < 0 || parent === current) return null;
    path.unshift(index);
    current = parent;
  }
  const visibleChildren: number[] = [];
  if (window.length) {
    const roots = collectDomRoots(document, (host) => !host.hasAttribute("data-formpilot-overlay"));
    for (const root of roots) {
      for (const host of root.querySelectorAll<HTMLIFrameElement>("iframe,frame")) {
        const index = childIndex(window, host.contentWindow);
        const rect = host.getBoundingClientRect();
        if (index >= 0 && host.clientWidth > 1 && host.clientHeight > 1 &&
            rect.width > 1 && rect.height > 1 && isVisible(host)) {
          visibleChildren.push(index);
        }
      }
    }
  }
  return { path, visibleChildren, hasChildren: window.length > 0 };
}
