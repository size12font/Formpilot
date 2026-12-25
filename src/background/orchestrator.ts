import {
  dismissDocuments,
  embeddedDocumentVisible,
  extractAllFrames,
  forgetTab,
  registerFrameContext,
  sendToDocument,
  type FrameExtraction
} from "./frameCoordinator";
import { createFillPlan, recomputePlanEntry } from "./mappingEngine";
import { planForStep, type StepReview } from "./stepReview";
import {
  discardLegacyCache,
  saveMappings,
  saveVerifiedMappings
} from "./signatureCache";
import { captureViewport } from "./screenshot";
import {
  createRequestRecord,
  discardRequests,
  getActiveRequest,
  removeActiveRequest,
  saveActiveRequest
} from "./requestStore";
import { parseMessage, requestFillResponse } from "../shared/messages";
import { sha256Hex } from "../shared/signature";
import { flattenProfile } from "../shared/profile";
import { safetyDecision } from "../shared/safety";
import {
  ENCRYPTED_PROFILE_KEY, PROFILE_KEY, SESSION_PASSPHRASE_KEY,
  SETTINGS_KEY, getProfile, getSettings
} from "../shared/storage";
import type {
  ActiveFillRequest,
  FieldDescriptor,
  FillPlan,
  FillPlanEntry,
  FillDiagnostics,
  MappingCorrection,
  RequestFillResponse,
  VerifyResult
} from "../shared/types";

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id === undefined ? null : tab;
}

const pending = new Map<number, string>();

async function dismissRequests(tabId?: number): Promise<void> {
  const removed = await discardRequests(tabId);
  await Promise.all(removed.map(dismissFrames));
}

async function dismissFrames(request: ActiveFillRequest): Promise<void> {
  const documents = new Set([request.topDocumentId, ...Object.keys(request.languages ?? {})]);
  for (const field of request.fields) {
    if (field.ref) documents.add(field.ref.documentId);
  }
  await dismissDocuments(request.tabId, request.requestId, [...documents]);
}

async function aggregatePlan(
  extractions: FrameExtraction[],
  captureTab: chrome.tabs.Tab | undefined,
  profile: NonNullable<Awaited<ReturnType<typeof getProfile>>>,
  preferredFrameId?: number
): Promise<FillPlan> {
  const canCapture = extractions.length === 1 && extractions[0]?.layout?.hasChildren === false &&
    extractions[0]?.fields.every((field) => safetyDecision(field).action === "allow");
  const screenshot = canCapture && captureTab ? await captureViewport(captureTab) : undefined;
  const topOrigin = extractions.find(({ frame }) => frame.isTop)?.frame.origin ?? "null";
  const plans = await Promise.all(
    extractions.map((extraction) =>
      createFillPlan({
        fields: extraction.fields,
        profile,
        url: extraction.url,
        frameOrigin: extraction.frame.origin,
        ...(!extraction.frame.isTop && { topOrigin }),
        pageLang: extraction.pageLang,
        pageTitle: extraction.pageTitle,
        ...(extraction.frame.isTop && screenshot ? { screenshot } : {})
      })
    )
  );
  const signature = await sha256Hex(plans.map((plan) => plan.signature).sort().join("|"));
  const entries = plans.flatMap((plan) =>
    plan.entries.map((entry) => ({ ...entry, signature: plan.signature }))
  );
  const forms = plans.flatMap((plan, index) => {
    const frame = extractions[index]!.frame;
    return (plan.forms ?? []).map((form, position) => {
      const label = form.label === form.key ? `Form ${position + 1}` : form.label;
      return { ...form, label, ...(!frame.isTop && { embeddedOrigin: frame.origin }) };
    });
  });
  const available = new Set(entries.filter((entry) => entry.status === "ready").map((entry) => entry.formKey));
  const preferred = plans.find((_, index) => extractions[index]?.frame.frameId === preferredFrameId);
  // A context-menu request inside a frame is explicit. Never substitute
  // another site's form just because it has more automatic matches.
  const selectedFormKey = preferred?.selectedFormKey ??
    plans.find((plan) => plan.selectedFormKey && available.has(plan.selectedFormKey))?.selectedFormKey ??
    plans.find((plan) => plan.forms?.length)?.selectedFormKey;
  return {
    signature,
    createdAt: Date.now(),
    visionUsed: plans.some((plan) => plan.visionUsed),
    entries,
    forms,
    ...(selectedFormKey ? { selectedFormKey } : {})
  };
}

async function handleFillRequest(
  tab?: chrome.tabs.Tab,
  preferredFrameId?: number,
  review?: StepReview
): Promise<RequestFillResponse> {
  const targetTab = tab?.id === undefined ? await activeTab() : tab;
  if (!targetTab?.id) return unavailable("No active tab.");
  const tabId = targetTab.id;
  if (review && pending.has(tabId)) return unavailable("A new preview is already opening.");
  const id = crypto.randomUUID();
  pending.set(tabId, id);
  let scanned: string[] = [];
  try {
    if (!review) await dismissRequests(tabId);
    const profile = await getProfile();
    if (!profile || !flattenProfile(profile).length) {
      return unavailable("Open Settings to add or unlock your profile.", "no-profile");
    }
    if (pending.get(tabId) !== id) return unavailable("Preview replaced. Try again.");
    const extractions = await extractAllFrames(tabId, id, () => pending.get(tabId) === id);
    scanned = extractions.map((extraction) => extraction.frame.documentId);
    if (pending.get(tabId) !== id) return unavailable("Preview replaced. Try again.");
    const top = extractions.find((extraction) => extraction.frame.isTop);
    if (!top) return unavailable("Open a web page with a form and try again.");
    if (review && top.frame.documentId !== review.previous.topDocumentId) {
      return unavailable("The page changed. Open a new preview.");
    }
    if (preferredFrameId !== undefined && !extractions.some((extraction) =>
      extraction.frame.frameId === preferredFrameId && extraction.fields.length
    )) {
      return unavailable("No fields found here. Open the form and try again.", "no-fillable-fields", extractions);
    }
    const fields = extractions.flatMap((extraction) => extraction.fields)
      .filter((field) => !review || field.formKey === review.formKey);
    if (!fields.length) {
      return unavailable(review
        ? "This form is no longer visible. Try again or open a new preview for a different form."
        : "No fields found. Open the form or its next step and try again.", "no-fillable-fields", extractions);
    }

    // A rescan leaves the old panel open until the new one is ready. Never
    // capture that panel, or map unrelated documents just to refresh one form.
    const sources = review ? extractions.flatMap((source) => {
      if (source.frame.documentId === fields[0]?.ref?.documentId) return [source];
      return source.frame.isTop ? [{ ...source, fields: [] }] : [];
    }) : extractions;
    const fresh = await aggregatePlan(sources, review ? undefined : targetTab, profile, preferredFrameId);
    const next = review ? await planForStep(review, fields, fresh) : { plan: fresh };
    if (!next) return unavailable("This form was replaced. Open a new preview.");
    const { plan } = next;
    if (review && !await getActiveRequest(review.previous.requestId)) {
      return unavailable("This preview has closed. Open a new preview.");
    }
    if (pending.get(tabId) !== id) return unavailable("The page or profile changed. Preview again.");
    const request = createRequestRecord({
      requestId: id, tabId, topDocumentId: top.frame.documentId, fields, ...next,
      languages: Object.fromEntries(extractions.map((item) => [item.frame.documentId, item.pageLang]))
    });
    await saveActiveRequest(request);
    try {
      if (pending.get(tabId) !== id) throw new Error("Preview superseded");
      const response = await sendToDocument<{ ok: boolean }>(tabId, top.frame.documentId, {
        kind: "SHOW_PREVIEW",
        requestId: id,
        ...(review && { replaces: review.previous.requestId }),
        expiresAt: request.expiresAt,
        plan,
        profileFields: flattenProfile(profile).map(({ key, label }) => ({ key, label }))
      });
      if (!response?.ok || pending.get(tabId) !== id) throw new Error("Preview unavailable");
      scanned = []; // The visible preview now owns these references.
    } catch {
      await removeActiveRequest(id);
      return unavailable("Could not open the preview. Reload the page and try again.");
    }
    return requestFillResponse(true, "Preview ready.", plan.entries.length, id, planDiagnostics(extractions, plan));
  } finally {
    if (pending.get(tabId) === id) pending.delete(tabId);
    if (scanned.length) void dismissDocuments(tabId, id, scanned);
  }
}

function unavailable(
  message: string,
  readiness: FillDiagnostics["readiness"] = "no-readable-document",
  extractions: FrameExtraction[] = []
): RequestFillResponse {
  return requestFillResponse(false, message, 0, undefined, {
    readiness, extractedFields: 0, ready: 0, lowConfidence: 0, blocked: 0,
    skippedSensitive: 0, skippedPrefilled: 0, unresolvedOption: 0,
    frameCount: extractions.length,
    documentIds: extractions.map((extraction) => extraction.frame.documentId),
    formCount: 0
  });
}

function planDiagnostics(extractions: FrameExtraction[], plan: FillPlan): FillDiagnostics {
  const count = (status: FillPlanEntry["status"]) =>
    plan.entries.filter((entry) => entry.status === status).length;
  const ready = count("ready");
  return {
    readiness: ready > 0 ? "preview-ready" : "safe-partial",
    extractedFields: extractions.reduce((total, extraction) => total + extraction.fields.length, 0),
    ready,
    lowConfidence: count("low-confidence"),
    blocked: count("blocked"),
    skippedSensitive: count("skipped-sensitive"),
    skippedPrefilled: count("skipped-prefilled"),
    unresolvedOption: count("unresolved-option"),
    frameCount: extractions.length,
    documentIds: extractions.map((extraction) => extraction.frame.documentId),
    formCount: plan.forms?.length ?? 0,
    ...(plan.selectedFormKey ? { selectedFormKey: plan.selectedFormKey } : {})
  };
}

function fieldLanguage(request: ActiveFillRequest, field: FieldDescriptor): string {
  return request.languages?.[field.ref?.documentId ?? request.topDocumentId] ?? "en";
}

function canonicalEntries(
  request: ActiveFillRequest,
  selections: Array<{
    fieldId: string;
    enabled: boolean;
    profileKey: string;
    transform: FillPlanEntry["transform"];
    value: string;
  }>,
  profile: NonNullable<Awaited<ReturnType<typeof getProfile>>>
): FillPlanEntry[] {
  const seen = new Set<string>();
  const originals = new Map(request.plan.entries.map((entry) => [entry.fieldId, entry]));
  const fields = new Map(request.fields.map((field) => [field.id, field]));
  return selections.flatMap((selection) => {
    if (!selection.enabled || !selection.value.trim() || seen.has(selection.fieldId)) return [];
    seen.add(selection.fieldId);
    const stored = originals.get(selection.fieldId);
    const field = fields.get(selection.fieldId);
    if (!stored || !field || stored.status === "blocked" || stored.status.startsWith("skipped-")) {
      return [];
    }
    const recomputed =
      stored.profileKey === selection.profileKey && stored.transform === selection.transform
        ? stored
        : recomputePlanEntry(field, profile, fieldLanguage(request, field), selection);
    if (recomputed.status !== "ready" ||
        (field.maxLength !== undefined && selection.value.length > field.maxLength) ||
        (recomputed.selectedOptionValue && recomputed.value !== selection.value)) return [];
    // Only unchanged suggestions may be learned automatically. A different
    // profile field or text override belongs to this fill until explicitly saved.
    if (recomputed === stored && selection.value === stored.value) return [stored];
    return [{ ...recomputed, value: selection.value, signature: undefined }];
  });
}

async function executeRequest(
  request: ActiveFillRequest,
  selections: Parameters<typeof canonicalEntries>[1]
): Promise<VerifyResult[]> {
  const [profile, settings] = await Promise.all([getProfile(), getSettings()]);
  if (!profile || !await getActiveRequest(request.requestId)) return [];
  const entries = canonicalEntries(request, selections, profile);
  const first = entries[0];
  const documentId = first?.ref?.documentId;
  if (!documentId || !first.formKey || entries.some((entry) =>
    entry.formKey !== first.formKey || entry.ref?.documentId !== documentId
  )) return [];

  if (documentId !== request.topDocumentId &&
      !await embeddedDocumentVisible(request.tabId, request.topDocumentId, documentId)) {
    return entries.map(({ fieldId }) => ({ fieldId, status: "blocked", expected: "", actual: "" }));
  }
  const response = await sendToDocument<VerifyResult[]>(request.tabId, documentId, {
    kind: "EXECUTE_FRAME",
    requestId: request.requestId,
    simulateTyping: settings.simulateTyping,
    documentId,
    entries
  }).catch(() => []);
  const verified = new Map(Array.isArray(response)
    ? response.map((result) => [result?.fieldId, result?.status])
    : []);
  // Only return outcomes, never values read from other frames.
  const results = entries.map(({ fieldId }): VerifyResult => ({
    fieldId, status: verified.get(fieldId) ?? "failed", expected: "", actual: ""
  }));
  const unchanged = entries.filter((entry) => entry.signature);
  const signature = unchanged[0]?.signature;
  if (signature) {
    await saveVerifiedMappings(signature, request.fields, unchanged, results, request.requestId)
      .catch(() => undefined); // A cache error cannot undo a verified write.
  }
  return results;
}

async function saveCorrections(request: ActiveFillRequest, corrections: MappingCorrection[]): Promise<void> {
  const profile = await getProfile();
  const first = request.plan.entries.find((entry) => entry.fieldId === corrections[0]?.fieldId);
  if (!profile || !first?.signature || !first.formKey) throw new Error("Preview unavailable");
  for (const correction of corrections) {
    const field = request.fields.find((candidate) => candidate.id === correction.fieldId);
    if (!field || field.formKey !== first.formKey ||
        recomputePlanEntry(field, profile, fieldLanguage(request, field), correction).status !== "ready") {
      throw new Error("Cannot save this mapping");
    }
  }
  await saveMappings(first.signature, request.fields, corrections, "manual", undefined, request.requestId);
}

async function recomputeRequestEntry(
  request: ActiveFillRequest,
  correction: MappingCorrection
): Promise<FillPlanEntry | null> {
  const profile = await getProfile();
  const field = request.fields.find((candidate) => candidate.id === correction.fieldId);
  if (!profile || !field) return null;
  // Keep the session snapshot immutable. Late replies cannot resurrect a closed preview.
  return recomputePlanEntry(field, profile, fieldLanguage(request, field), correction);
}

async function highlightRequest(request: ActiveFillRequest, fieldId: string | null): Promise<void> {
  const id = request.requestId;
  if (!fieldId) {
    const documents = new Set(
      request.plan.entries.map((entry) => entry.ref?.documentId).filter(Boolean)
    );
    await Promise.allSettled(
      [...documents].map((documentId) =>
        sendToDocument(request.tabId, documentId!, {
          kind: "HIGHLIGHT_FIELD",
          requestId: id,
          fieldId: null
        })
      )
    );
    return;
  }
  const entry = request.plan.entries.find((candidate) => candidate.fieldId === fieldId);
  if (!entry?.ref) return;
  await sendToDocument(request.tabId, entry.ref.documentId, {
    kind: "HIGHLIGHT_FIELD",
    requestId: id,
    fieldId
  });
}

async function handlePreviewMessage(
  message: ReturnType<typeof parseMessage> & { requestId: string },
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  const request = await getActiveRequest(message.requestId);
  if (message.kind === "CHECK_FRAME") {
    if (!request || sender.tab?.id !== request.tabId || !sender.documentId ||
        !request.fields.some((field) => field.ref?.documentId === sender.documentId)) return false;
    return embeddedDocumentVisible(request.tabId, request.topDocumentId, sender.documentId);
  }
  const popup = __FORMPILOT_QA_PROFILE__ && sender.url?.split("?")[0] === chrome.runtime.getURL("popup.html");
  if (!request || (!popup && (sender.tab?.id !== request.tabId || sender.documentId !== request.topDocumentId))) {
    return null;
  }
  switch (message.kind) {
    case "REVIEW_STEP":
      if (popup || !sender.tab || !request.plan.forms?.some((form) =>
        form.key === message.formKey && form.supportsStepReview
      )) return null;
      return handleFillRequest(sender.tab, undefined, { previous: request, formKey: message.formKey });
    case "EXECUTE_REQUEST":
      return executeRequest(request, message.selections);
    case "SAVE_MAPPING":
      await saveCorrections(request, message.corrections);
      break;
    case "RECOMPUTE_ENTRY":
      return recomputeRequestEntry(request, message.correction);
    case "HIGHLIGHT_REQUEST":
      await highlightRequest(request, message.fieldId);
      break;
    case "CANCEL_REQUEST":
      await removeActiveRequest(request.requestId);
      await dismissFrames(request);
      break;
    default:
      return null;
  }
  return { ok: true };
}

async function previewFromShortcut(tab?: chrome.tabs.Tab, frameId?: number): Promise<void> {
  const response = await handleFillRequest(tab, frameId).catch(() => unavailable("Preview unavailable."));
  if (response.diagnostics?.readiness === "no-profile") await chrome.runtime.openOptionsPage();
  else if (!response.ok) await chrome.action.openPopup();
}

export function setupBackground(): void {
  void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === "local" && [PROFILE_KEY, ENCRYPTED_PROFILE_KEY, SETTINGS_KEY].some((key) => key in changes)) ||
        (area === "session" && SESSION_PASSPHRASE_KEY in changes)) {
      pending.clear();
      void dismissRequests().catch(() => undefined);
    }
  });
  const clearTab = (tabId: number) => {
    pending.delete(tabId);
    forgetTab(tabId);
    void dismissRequests(tabId).catch(() => undefined);
  };
  chrome.tabs.onRemoved.addListener(clearTab);
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === "loading") clearTab(tabId);
  });

  chrome.runtime.onInstalled.addListener(() => {
    void discardLegacyCache();
    chrome.contextMenus.create({
      id: "formpilot-fill",
      title: "FormPilot: preview this form",
      contexts: ["page", "editable"]
    });
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "formpilot-fill" && tab?.id) void previewFromShortcut(tab, info.frameId).catch(() => undefined);
  });
  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === "fill-current-form") void previewFromShortcut(tab).catch(() => undefined);
  });

  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const message = parseMessage(raw);
    if (!message) return false;
    if (message.kind === "FRAME_READY") {
      registerFrameContext({
        ...(sender.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
        ...(sender.frameId !== undefined ? { frameId: sender.frameId } : {}),
        ...(sender.documentId ? { documentId: sender.documentId } : {}),
        ...(sender.origin ? { origin: sender.origin } : {})
      });
      return false;
    }
    if (message.kind === "REQUEST_FILL") {
      void (message.tabId !== undefined
        ? chrome.tabs.get(message.tabId).then((tab) => handleFillRequest(tab))
        : handleFillRequest(sender.tab)
      ).catch(() => unavailable("Could not read this page. Reload it and try again.")).then(sendResponse);
      return true;
    }
    if (message.kind === "REVIEW_STEP" || message.kind === "CHECK_FRAME" ||
        message.kind === "EXECUTE_REQUEST" || message.kind === "SAVE_MAPPING" ||
        message.kind === "RECOMPUTE_ENTRY" || message.kind === "HIGHLIGHT_REQUEST" ||
        message.kind === "CANCEL_REQUEST") {
      void handlePreviewMessage(message, sender).catch(() => null).then(sendResponse);
      return true;
    }
    return false;
  });
}
