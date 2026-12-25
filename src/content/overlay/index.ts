import { closeOverlay, mountOverlay, type OverlayProps } from "./Overlay";

let activeRequestId: string | undefined;

export function isPreviewOpen(requestId: string): boolean {
  return requestId === activeRequestId;
}

export function dismissPreview(requestId: string): void {
  if (requestId === activeRequestId) closeOverlay();
}

export function showPreviewOverlay(
  requestId: string,
  expiresAt: number,
  props: Omit<OverlayProps, "onCancel">
): void {
  closeOverlay();
  activeRequestId = requestId;
  const timeout = window.setTimeout(() => dismissPreview(requestId), Math.max(0, expiresAt - Date.now()));
  window.addEventListener("pagehide", closeOverlay, { once: true });
  mountOverlay({
    ...props,
    onCancel: () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", closeOverlay);
      activeRequestId = undefined;
      void chrome.runtime.sendMessage({ kind: "CANCEL_REQUEST", requestId }).catch(() => undefined);
    }
  });
}
