import { beforeEach, describe, expect, it, vi } from "vitest";
import { embeddedDocumentVisible, extractAllFrames, frameContexts, visibleDocuments } from "@/background/frameCoordinator";

const top = { path: [], visibleChildren: [0], hasChildren: true };
const child = { path: [0], visibleChildren: [], hasChildren: false };

describe("frame coordinator", () => {
  beforeEach(() => {
    Object.assign(chrome, {
      runtime: {
        ContextType: { TAB: "TAB" },
        getContexts: vi.fn(async () => [
          {
            contextId: "top-context",
            contextType: "TAB",
            documentId: "top-document",
            documentOrigin: "https://example.test",
            documentUrl: "https://example.test/",
            frameId: 0,
            tabId: 7,
            windowId: 1,
            incognito: false
          },
          {
            contextId: "child-context",
            contextType: "TAB",
            documentId: "child-document",
            documentOrigin: "https://forms.test",
            documentUrl: "https://forms.test/embed",
            frameId: 3,
            tabId: 7,
            windowId: 1,
            incognito: false
          }
        ]),
        getManifest: vi.fn(() => ({ content_scripts: [] }))
      },
      tabs: {
        sendMessage: vi.fn(async (_tabId, message) => ({
          layout: message.frame.isTop ? top : child,
          fields: [
            {
              id: "fp-1",
              frameId: message.frame.frameId,
              ref: {
                frameId: message.frame.frameId,
                documentId: message.frame.documentId,
                localId: "fp-1",
                formKey: "form:0",
                occurrence: 0,
                locator: { tag: "input", formKey: "form:0", occurrence: 0 }
              },
              formKey: "form:0",
              tag: "input",
              label: "Email",
              nearbyText: "",
              sectionHeading: null,
              bbox: { x: 0, y: 0, w: 100, h: 20 }
            }
          ],
          url: message.frame.isTop ? "https://example.test/" : "https://forms.test/embed",
          pageLang: "en",
          pageTitle: "Form"
        }))
      }
    });
  });

  it("enumerates top and child documents", async () => {
    const frames = await frameContexts(7);
    expect(frames.every((frame) => !("url" in frame))).toBe(true);
    expect(frames.map((frame) => [frame.documentId, frame.isTop])).toEqual([
      ["top-document", true],
      ["child-document", false]
    ]);
  });

  it("keeps the top form available when another document stops responding", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.mocked(chrome.tabs.sendMessage);
      const reply = send.getMockImplementation()!;
      send.mockImplementationOnce(reply).mockImplementationOnce(() => new Promise(() => {}));
      const scan = extractAllFrames(7, "scan");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await Promise.race([scan, "pending"])).toMatchObject([{ frame: { isTop: true } }]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses an embedded fill when its parent stops reporting visibility", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(chrome.tabs.sendMessage).mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementationOnce(async () => child);
      const check = embeddedDocumentVisible(7, "top-document", "child-document");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await Promise.race([check, "pending"])).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never infers a frame's origin from a URL when Chrome withholds it", async () => {
    const contexts = await chrome.runtime.getContexts({});
    delete contexts[1]!.documentOrigin;
    vi.mocked(chrome.runtime.getContexts).mockImplementationOnce(async () => contexts);
    expect((await frameContexts(7))[1]?.origin).toBe("null");
  });

  it("targets each document and globalizes duplicate local IDs", async () => {
    const extractions = await extractAllFrames(7, "request-1");
    expect(extractions.flatMap((item) => item.fields.map((field) => field.id))).toEqual([
      "top-document:fp-1",
      "child-document:fp-1"
    ]);
    expect(chrome.tabs.sendMessage).toHaveBeenNthCalledWith(
      2,
      7,
      expect.objectContaining({ kind: "EXTRACT_FRAME" }),
      { documentId: "child-document" }
    );
  });

  it("waits for a delayed iframe context after the top frame is already registered", async () => {
    const contexts = await chrome.runtime.getContexts({});
    const getContexts = chrome.runtime.getContexts as ReturnType<typeof vi.fn>;
    getContexts.mockResolvedValueOnce([contexts[0]])
      .mockResolvedValueOnce([contexts[0]])
      .mockResolvedValueOnce(contexts);
    Object.assign(chrome, {
      scripting: { executeScript: vi.fn(async () => [{ result: 1 }]) }
    });
    (chrome.runtime.getManifest as ReturnType<typeof vi.fn>).mockReturnValue({
      content_scripts: [{ js: ["content.js"] }]
    });
    const extractions = await extractAllFrames(7, "delayed-child");
    expect(extractions.map((item) => item.frame.documentId)).toEqual([
      "top-document", "child-document"
    ]);
  });

  it("drops stale registry documents when runtime reports a new navigation", async () => {
    const { registerFrameContext } = await import("@/background/frameCoordinator");
    registerFrameContext({
      tabId: 7,
      frameId: 0,
      documentId: "old-document"
    });
    (chrome.runtime.getContexts as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        contextType: "TAB",
        documentId: "new-document",
        documentOrigin: "https://example.test",
        documentUrl: "https://example.test/new",
        frameId: 0,
        tabId: 7
      }
    ]);
    await expect(frameContexts(7)).resolves.toEqual([
      expect.objectContaining({ documentId: "new-document", isTop: true })
    ]);
  });

  it("requires every host in a nested frame path to be visible", async () => {
    const [main, embedded] = await frameContexts(7);
    const nested = { ...embedded!, documentId: "nested" };
    const leaf = { frame: nested, layout: { ...child, path: [0, 1] } };
    const parent = { frame: embedded!, layout: { ...child, visibleChildren: [1] } };
    const root = { frame: main!, layout: top };
    expect(visibleDocuments([leaf, parent, root]).has("nested")).toBe(true);
    const replacement = { ...parent, frame: { ...embedded!, documentId: "replacement" } };
    expect(visibleDocuments([leaf, parent, replacement, root])).toEqual(new Set(["top-document"]));
    expect(visibleDocuments([root, leaf]).has("nested")).toBe(false);
    expect(visibleDocuments([root, { ...parent, layout: null }, leaf]).has("nested")).toBe(false);
    expect(visibleDocuments([{ ...root, layout: { ...top, visibleChildren: [] } }, parent, leaf]))
      .toEqual(new Set(["top-document"]));
  });

  it("does not let a late retry overwrite the next preview's field references", async () => {
    const send = vi.mocked(chrome.tabs.sendMessage);
    send.mockImplementationOnce(async () => ({
      fields: [], layout: top, url: "https://example.test/", pageLang: "en", pageTitle: "Late"
    }));
    await extractAllFrames(7, "old", () => send.mock.calls.length === 0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("rejects child frames if the parent returns malformed data", async () => {
    const send = vi.mocked(chrome.tabs.sendMessage);
    send.mockImplementationOnce(async () => ({
      fields: [null], layout: top, url: "https://example.test/", pageLang: "en", pageTitle: "Broken"
    }));
    // No confirmed top document means no safe path to any child.
    expect(await extractAllFrames(7, "bad-response")).toEqual([]);
    expect(send).toHaveBeenCalledWith(7, { kind: "DISMISS_PREVIEW", requestId: "bad-response" },
      { documentId: "child-document" });
  });

  it("retries a late-loading document before classifying it empty", async () => {
    const sendMessage = chrome.tabs.sendMessage as ReturnType<typeof vi.fn>;
    sendMessage.mockReset();
    sendMessage
      .mockResolvedValueOnce({ fields: [], layout: top, url: "https://example.test/", pageLang: "en", pageTitle: "Late" })
      .mockResolvedValueOnce({ fields: [], layout: top, url: "https://example.test/", pageLang: "en", pageTitle: "Late" })
      .mockResolvedValueOnce({
        layout: top, fields: [{ frameId: 0, id: "email", tag: "input", label: "Email", nearbyText: "", sectionHeading: null, bbox: { x: 0, y: 0, w: 100, h: 20 } }],
        url: "https://example.test/", pageLang: "en", pageTitle: "Late"
      });
    sendMessage.mockResolvedValueOnce({
      layout: child, fields: [{ frameId: 3, id: "email", tag: "input", label: "Email", nearbyText: "", sectionHeading: null, bbox: { x: 0, y: 0, w: 100, h: 20 } }],
      url: "https://example.test/", pageLang: "en", pageTitle: "Late"
    });
    await expect(extractAllFrames(7, "late-request")).resolves.toHaveLength(2);
    expect(sendMessage).toHaveBeenCalledTimes(4);
  });
});
