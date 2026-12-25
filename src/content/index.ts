import { fillEntries } from "./actuator";
import { clearExtractedFields, extractFields } from "./extractor";
import { frameLayout } from "./frameLayout";
import { highlightField } from "./highlight";
import { dismissPreview, isPreviewOpen, showPreviewOverlay } from "./overlay";
import { verifyEntriesLifecycle } from "./verifier";
import { parseMessage, type Msg } from "../shared/messages";
import type {
  FillPlanEntry,
  MappingCorrection,
  VerifyResult
} from "../shared/types";

const SETUP_KEY = "__formpilotContentReady";

async function fillAndVerify({ entries, simulateTyping, requestId }: Extract<Msg, { kind: "EXECUTE_FRAME" }>) {
  const attempts = await fillEntries(entries, {
    simulateTyping,
    ...(window !== window.top && {
      frameVisible: async () => await chrome.runtime.sendMessage({ kind: "CHECK_FRAME", requestId }) === true
    })
  });
  const filledIds = new Set(
    attempts.filter((attempt) => attempt.status === "filled").map((attempt) => attempt.fieldId)
  );
  const verified = filledIds.size ? await verifyEntriesLifecycle(
    entries.filter((entry) => filledIds.has(entry.fieldId))
  ) : [];
  // Keep page values, validation text and checkpoint details in their document.
  const outcomes = new Map(verified.map(({ fieldId, status }) => [fieldId, status]));
  return attempts.map(({ fieldId, status }) => ({
    fieldId, status: status === "filled" ? outcomes.get(fieldId) ?? "failed" : status
  }));
}

function selections(entries: FillPlanEntry[]) {
  return entries.map((entry) => ({
    fieldId: entry.fieldId,
    enabled: true,
    profileKey: entry.profileKey,
    transform: entry.transform,
    value: entry.value
  }));
}

function showRemotePreview({ requestId, plan, profileFields, expiresAt }: Extract<Msg, { kind: "SHOW_PREVIEW" }>): void {
  showPreviewOverlay(requestId, expiresAt, {
    plan,
    profileFields,
    onReviewStep: (formKey) => chrome.runtime.sendMessage({ kind: "REVIEW_STEP", requestId, formKey }),
    onFill: async (entries) =>
      chrome.runtime.sendMessage({
        kind: "EXECUTE_REQUEST",
        requestId,
        selections: selections(entries)
      }) as Promise<VerifyResult[]>,
    onSave: async (corrections: MappingCorrection[]) => {
      const response = await chrome.runtime.sendMessage({
        kind: "SAVE_MAPPING",
        requestId,
        corrections
      });
      if (!response?.ok) throw new Error("Could not save corrections");
    },
    onHighlight: (fieldId) => {
      void chrome.runtime.sendMessage({
        kind: "HIGHLIGHT_REQUEST",
        requestId,
        fieldId
      }).catch(() => undefined);
    },
    onCorrect: async (correction) =>
      chrome.runtime.sendMessage({
        kind: "RECOMPUTE_ENTRY",
        requestId,
        correction
      }) as Promise<FillPlanEntry>
  });
}

export function setupContentScript(): void {
  // Reinjection can follow a worker restart. Announce the document even when
  // this isolated world already has a listener.
  void chrome.runtime.sendMessage({ kind: "FRAME_READY" }).catch(() => undefined);
  const state = globalThis as typeof globalThis & { [SETUP_KEY]?: boolean };
  if (state[SETUP_KEY]) return;
  state[SETUP_KEY] = true;

  // Only the public QA harness needs a page-visible readiness marker.
  if (__FORMPILOT_QA_PROFILE__) document.documentElement.dataset.formpilotReady = "true";

  let extractedFor: string | undefined;
  const invalidate = () => {
    extractedFor = undefined;
    clearExtractedFields();
    highlightField(null);
  };
  window.addEventListener("pagehide", invalidate);

  chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const message = parseMessage(raw);
    if (!message) return false;

    if (message.kind === "FRAME_LAYOUT") {
      sendResponse(frameLayout());
      return false;
    }

    if (message.kind === "EXTRACT_FRAME") {
      extractedFor = message.requestId;
      sendResponse({
        fields: extractFields(message.frame),
        // Matching needs the site and path, never a query, fragment or data URL.
        url: /^https?:$/.test(location.protocol) ? location.origin + location.pathname : "about:blank",
        pageLang: document.documentElement.lang || navigator.language || "en",
        pageTitle: document.title,
        layout: frameLayout()
      });
      return false;
    }

    if (message.kind === "SHOW_PREVIEW") {
      if (window.top !== window || message.requestId !== extractedFor) return false;
      if (message.replaces && !isPreviewOpen(message.replaces)) return false;
      showRemotePreview(message);
      sendResponse({ ok: true });
      return false;
    }

    if (message.kind === "DISMISS_PREVIEW") {
      if (message.requestId === extractedFor) invalidate();
      dismissPreview(message.requestId);
      sendResponse({ ok: true });
      return false;
    }

    if (message.kind === "EXECUTE_FRAME") {
      if (
        message.requestId !== extractedFor || message.entries.some(
          (entry) => entry.ref && entry.ref.documentId !== message.documentId
        )
      ) {
        sendResponse(
          message.entries.map((entry) => ({
            fieldId: entry.fieldId,
            status: "failed",
            message: "stale document"
          }))
        );
        return false;
      }
      void fillAndVerify(message).catch(() => []).then(sendResponse);
      return true;
    }

    if (message.kind === "HIGHLIGHT_FIELD") {
      if (message.requestId === extractedFor) highlightField(message.fieldId);
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
}
