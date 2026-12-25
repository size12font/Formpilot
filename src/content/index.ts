import { fillEntries } from "./actuator";
import { clearExtractedFields, extractFields } from "./extractor";
import { highlightField } from "./highlight";
import { dismissPreview, showPreviewOverlay } from "./overlay";
import { verifyEntriesLifecycle } from "./verifier";
import { fieldsResponse, parseMessage, type Msg } from "../shared/messages";
import type {
  FillPlanEntry,
  MappingCorrection,
  VerifyResult
} from "../shared/types";

const SETUP_KEY = "__formpilotContentReady";

async function fillAndVerify(entries: FillPlanEntry[], simulateTyping: boolean): Promise<VerifyResult[]> {
  const attempts = await fillEntries(entries, { simulateTyping });
  const filledIds = new Set(
    attempts.filter((attempt) => attempt.status === "filled").map((attempt) => attempt.fieldId)
  );
  const verified = await verifyEntriesLifecycle(
    entries.filter((entry) => filledIds.has(entry.fieldId))
  );
  const failures: VerifyResult[] = attempts.flatMap((attempt) => {
    if (attempt.status === "filled") return [];
    return [
      {
        fieldId: attempt.fieldId,
        status:
          attempt.status === "blocked"
            ? "blocked"
            : attempt.status === "unsupported"
              ? "unsupported"
              : "failed",
        expected: entries.find((entry) => entry.fieldId === attempt.fieldId)?.value ?? "",
        actual: "",
        ...(attempt.message ? { message: attempt.message } : {})
      }
    ];
  });
  return [...verified, ...failures];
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
        signature: plan.signature,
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

  document.documentElement.dataset.formpilotReady = "true";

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

    if (message.kind === "EXTRACT_FIELDS") {
      sendResponse(
        fieldsResponse(
          extractFields(),
          window.location.href,
          document.documentElement.lang || navigator.language || "en",
          document.title
        )
      );
      return false;
    }

    if (message.kind === "EXTRACT_FRAME") {
      extractedFor = message.requestId;
      sendResponse(
        fieldsResponse(
          extractFields(message.frame),
          window.location.href,
          document.documentElement.lang || navigator.language || "en",
          document.title
        )
      );
      return false;
    }

    if (message.kind === "SHOW_PREVIEW") {
      if (window.top !== window || message.requestId !== extractedFor) return false;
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
            expected: entry.value,
            actual: "",
            message: "stale document"
          }))
        );
        return false;
      }
      void fillAndVerify(message.entries, message.simulateTyping).catch(() => []).then(sendResponse);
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
