import { FrameExtractionSchema, FrameLayoutSchema } from "../shared/messages";
import type { ExtractFieldsResponse, FieldDescriptor, FrameLayout, FrameRef } from "../shared/types";

const registeredFrames = new Map<number, Map<string, FrameRef>>();

export function forgetTab(tabId: number): void {
  registeredFrames.delete(tabId);
}

export function registerFrameContext(input: {
  tabId?: number;
  frameId?: number;
  documentId?: string;
  origin?: string;
}): void {
  if (input.tabId === undefined || input.frameId === undefined || !input.documentId) return;
  const frames = registeredFrames.get(input.tabId) ?? new Map<string, FrameRef>();
  for (const [id, frame] of frames) {
    if (frame.frameId === input.frameId) frames.delete(id);
  }
  frames.set(input.documentId, {
    frameId: input.frameId,
    documentId: input.documentId,
    // A sandboxed document can have a normal URL and an opaque origin.
    origin: input.origin || "null",
    isTop: input.frameId === 0
  });
  registeredFrames.set(input.tabId, frames);
}

function contextFrame(context: chrome.runtime.ExtensionContext): FrameRef | null {
  if (context.tabId < 0 || context.frameId < 0 || !context.documentId) return null;
  return {
    frameId: context.frameId,
    documentId: context.documentId,
    origin: context.documentOrigin || "null",
    isTop: context.frameId === 0
  };
}

export async function frameContexts(tabId: number): Promise<FrameRef[]> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.TAB],
    tabIds: [tabId]
  });
  const discovered = contexts
    .map(contextFrame)
    .filter((frame): frame is FrameRef => frame !== null);
  const known = [...(registeredFrames.get(tabId)?.values() ?? [])];
  // Runtime contexts are authoritative after navigation. Registry only
  // recovers pages where Chrome has not surfaced contexts yet.
  if (discovered.length > 0) return discovered.sort((left, right) => left.frameId - right.frameId);
  return known.sort((left, right) => left.frameId - right.frameId);
}

// A suspended document can hold a message port open indefinitely. Limit
// discovery and cleanup, never time out a write that might still happen.
async function frameReply<T>(task: Promise<T>, timeoutMs = 3_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Frame did not respond")), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function injectAllFrames(tabId: number): Promise<void> {
  const files = (chrome.runtime.getManifest().content_scripts ?? []).flatMap(
    (script) => script.js ?? []
  );
  if (files.length === 0) throw new Error("No content script configured.");
  await frameReply(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files }));
}

async function topFrameCount(tabId: number): Promise<number> {
  try {
    const result = await frameReply(chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => window.length
    }), 1_000);
    return Number(result[0]?.result ?? 0);
  } catch {
    return 0;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureFrameContexts(tabId: number): Promise<FrameRef[]> {
  let frames = await frameContexts(tabId);
  // A top context can arrive before dynamically inserted iframe contexts.
  // Only recover when DOM reports an iframe not represented by a context.
  const top = frames.some((frame) => frame.isTop);
  const iframeCount = top ? await topFrameCount(tabId) : 0;
  const childCount = frames.filter((frame) => !frame.isTop).length;
  const needsRecovery = !top || iframeCount > childCount;
  if (!needsRecovery) return frames;
  for (let recoveryAttempt = 0; recoveryAttempt < 2; recoveryAttempt += 1) {
    try {
      await injectAllFrames(tabId);
    } catch {
      if (recoveryAttempt === 1) break;
    }
    for (let attempt = 0; attempt < 15; attempt += 1) {
      await wait(100);
      frames = await frameContexts(tabId);
      if (frames.some((frame) => frame.isTop) &&
          frames.filter((frame) => !frame.isTop).length >= iframeCount) return frames;
    }
  }
  return frames;
}

export interface FrameExtraction extends ExtractFieldsResponse {
  requestId: string;
  frame: FrameRef;
  layout: FrameLayout | null;
}

export async function extractFrame(
  tabId: number,
  requestId: string,
  frame: FrameRef
): Promise<FrameExtraction> {
  const response = FrameExtractionSchema.parse(await sendToDocument(
    tabId, frame.documentId, { kind: "EXTRACT_FRAME", requestId, frame }
  ));
  const fields: FieldDescriptor[] = response.fields.map((field) => ({
    ...field,
    id: `${frame.documentId}:${field.ref?.localId ?? field.id}`,
    frameId: frame.frameId,
    formKey: `${frame.documentId}:${field.formKey ?? field.ref?.formKey ?? "document"}`,
    ...(field.form
      ? {
          form: {
            ...field.form,
            key: `${frame.documentId}:${field.form.key}`
          }
        }
      : {}),
    ...(field.ref
      ? {
          ref: {
            ...field.ref,
            frameId: frame.frameId,
            documentId: frame.documentId
          }
        }
      : {})
  }));
  return { requestId, frame, ...response, fields };
}

async function extractFrameWhenReady(
  tabId: number,
  requestId: string,
  frame: FrameRef,
  isCurrent: () => boolean
): Promise<FrameExtraction> {
  let extraction = await extractFrame(tabId, requestId, frame);
  for (let attempt = 0; attempt < 8 && extraction.fields.length === 0; attempt += 1) {
    await wait(250);
    if (!isCurrent()) break;
    extraction = await extractFrame(tabId, requestId, frame);
  }
  return extraction;
}

// A visible field in an invisible iframe is still hidden. Walk the chain
// from the top document and fail closed if any parent failed to respond.
export function visibleDocuments(
  frames: Array<{ frame: FrameRef; layout: FrameLayout | null }>
): Set<string> {
  const visible = new Set<string>();
  const eligiblePaths = new Set([""]);
  const ordered = frames.flatMap(({ frame, layout }) => layout ? [{ frame, layout }] : [])
    .sort((a, b) => a.layout.path.length - b.layout.path.length);
  // Hosts may move or get replaced between replies. An ambiguous path
  // proves visibility for neither document, nor for any of its children.
  const counts = new Map<string, number>();
  for (const { layout } of ordered) {
    const path = layout.path.join("/");
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  for (const { frame, layout } of ordered) {
    if (frame.isTop !== (layout.path.length === 0)) continue;
    const path = layout.path.join("/");
    if (!eligiblePaths.has(path) || counts.get(path) !== 1) continue;
    visible.add(frame.documentId);
    for (const child of layout.visibleChildren) {
      eligiblePaths.add([...layout.path, child].join("/"));
    }
  }
  return visible;
}

export async function embeddedDocumentVisible(tabId: number, topId: string, targetId: string): Promise<boolean> {
  const frames = await frameContexts(tabId);
  if (!frames.some((frame) => frame.isTop && frame.documentId === topId)) return false;
  const layouts = await Promise.all(frames.map(async (frame) => ({
    frame,
    layout: await sendToDocument<FrameLayout>(tabId, frame.documentId, { kind: "FRAME_LAYOUT" })
      .then((value) => FrameLayoutSchema.parse(value)).catch(() => null)
  })));
  return visibleDocuments(layouts).has(targetId);
}

export async function extractAllFrames(
  tabId: number,
  requestId: string,
  isCurrent: () => boolean = () => true
): Promise<FrameExtraction[]> {
  const frames = await ensureFrameContexts(tabId);
  if (!isCurrent()) return [];
  const results = await Promise.allSettled(
    frames.map((frame) => extractFrameWhenReady(tabId, requestId, frame, isCurrent))
  );
  const extractions = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const visible = visibleDocuments(extractions);
  // Unavailable and hidden frames have no active request to close later.
  void dismissDocuments(tabId, requestId, frames.map((frame) => frame.documentId).filter((id) => !visible.has(id)));
  return extractions.filter(({ frame }) => visible.has(frame.documentId));
}

export async function dismissDocuments(tabId: number, requestId: string, documents: string[]): Promise<void> {
  await Promise.allSettled(documents.map((id) =>
    sendToDocument(tabId, id, { kind: "DISMISS_PREVIEW", requestId })
  ));
}

export async function sendToDocument<T>(
  tabId: number,
  documentId: string,
  message: { kind: string; [key: string]: unknown }
): Promise<T> {
  const reply = chrome.tabs.sendMessage(tabId, message, { documentId }) as Promise<T>;
  return message.kind === "EXECUTE_FRAME" ? reply : frameReply(reply);
}
