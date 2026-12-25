import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestRecord, discardRequests, getActiveRequest, saveActiveRequest } from "@/background/requestStore";
import { closeOverlay } from "@/content/overlay/Overlay";
import { dismissPreview, showPreviewOverlay } from "@/content/overlay";

const plan = { signature: "synthetic", createdAt: 0, visionUsed: false, entries: [] };
const record = (requestId: string, tabId: number) => createRequestRecord({
  requestId, tabId, topDocumentId: "example", fields: [], plan
});
const data = new Map<string, unknown>();
const session = {
  getKeys: async () => [...data.keys()],
  get: vi.fn(async (keys: string | string[]) => Object.fromEntries(
    [keys].flat().map((key) => [key, data.get(key)])
  )),
  set: async (items: Record<string, unknown>) => {
    Object.entries(items).forEach(([key, value]) => data.set(key, value));
  },
  remove: async (keys: string | string[]) => {
    [keys].flat().forEach((key) => data.delete(key));
  }
};
const sendMessage = vi.fn(async () => ({ ok: true }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { storage: { session }, runtime: { sendMessage } });
});

afterEach(() => {
  closeOverlay();
  data.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("preview lifetime", () => {
  it("clears replaced and expired previews without reading unrelated session data", async () => {
    data.set("profilePassphrase", "synthetic");
    const previous = record("previous", 1);
    const other = record("other", 2);
    const expired = { ...record("expired", 3), expiresAt: Date.now() };
    for (const request of [previous, other, expired]) await saveActiveRequest(request);
    expect(await discardRequests(1)).toEqual([previous, expired]);
    expect(session.get).toHaveBeenCalledWith(["activeRequest:previous", "activeRequest:other", "activeRequest:expired"]);
    expect(await getActiveRequest("other")).toEqual(other);
    expect(await discardRequests()).toEqual([other]);
    expect([...data.keys()]).toEqual(["profilePassphrase"]);
  });

  it("enforces expiry even if the page's cleanup timer was suspended", async () => {
    const request = record("slow", 5);
    await saveActiveRequest(request);
    vi.setSystemTime(request.expiresAt);
    expect(await getActiveRequest("slow")).toBeNull();
    expect(data.size).toBe(0);
  });

  it("closes only the matching overlay and retires each request once", () => {
    const handlers = {
      plan, profileFields: [], onFill: vi.fn(), onSave: vi.fn(), onCorrect: vi.fn(), onHighlight: vi.fn(),
      onReviewStep: vi.fn()
    };
    showPreviewOverlay("old", Date.now() + 100, handlers);
    showPreviewOverlay("new", Date.now() + 200, handlers);
    dismissPreview("old");
    vi.advanceTimersByTime(100);
    expect(document.querySelector("[data-formpilot-overlay]")).not.toBeNull();
    vi.advanceTimersByTime(100);
    expect(document.querySelector("[data-formpilot-overlay]")).toBeNull();
    expect(sendMessage.mock.calls).toEqual([
      [{ kind: "CANCEL_REQUEST", requestId: "old" }],
      [{ kind: "CANCEL_REQUEST", requestId: "new" }]
    ]);
  });
});
