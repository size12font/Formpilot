import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCachedMappings,
  saveMappings,
  saveVerifiedMappings
} from "@/background/signatureCache";
import { createFillPlan } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";
import { formSignature } from "@/shared/signature";
import { CACHE_KEY } from "@/shared/storage";
import type { FieldDescriptor, FillPlanEntry } from "@/shared/types";

const field: FieldDescriptor = {
  id: "email",
  frameId: 0,
  formKey: "form:0",
  occurrence: 0,
  tag: "input",
  type: "email",
  name: "email",
  label: "Email",
  nearbyText: "",
  sectionHeading: null,
  bbox: { x: 0, y: 0, w: 100, h: 20 }
};

const entry: FillPlanEntry = {
  fieldId: "email",
  profileKey: "contact.emails[0].value",
  transform: "none",
  value: "avery.example@example.com",
  confidence: 1,
  status: "ready"
};

describe("cache v2", () => {
  const data = new Map<string, unknown>();

  beforeEach(() => {
    data.clear();
    chrome.storage.local.get = vi.fn(async (key: string | string[]) => {
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.map((item) => [item, data.get(item)]));
    }) as unknown as typeof chrome.storage.local.get;
    chrome.storage.local.set = vi.fn(async (items: Record<string, unknown>) => {
      Object.entries(items).forEach(([key, value]) => data.set(key, value));
    });
  });

  it("stores verified mappings and rehydrates candidates", async () => {
    await saveVerifiedMappings("signature", [field], [entry], [
      { fieldId: "email", status: "ok", expected: entry.value, actual: entry.value }
    ]);
    expect(await getCachedMappings("signature", [field])).toMatchObject([
      { fieldId: "email", profileKey: "contact.emails[0].value", confidence: 1 }
    ]);
  });

  it("keeps manual corrections when an older preview verifies a different match", async () => {
    await saveMappings("signature", [field], [
      { fieldId: "email", profileKey: "custom.department", transform: "none" }
    ]);
    await saveVerifiedMappings("signature", [field], [entry], [
      { fieldId: "email", status: "ok", expected: entry.value, actual: entry.value }
    ]);
    expect(await getCachedMappings("signature", [field])).toMatchObject([
      { fieldId: "email", profileKey: "custom.department" }
    ]);
  });

  it("rejects a save if its request expired while waiting for the profile lock", async () => {
    await expect(saveMappings("signature", [field], [
      { fieldId: "email", profileKey: "custom.department", transform: "none" }
    ], "manual", undefined, "retired")).rejects.toThrow("Preview expired");
    expect(data.get(CACHE_KEY)).toBeUndefined();
  });

  it("does not recreate deleted matches before the session cleanup event arrives", async () => {
    vi.mocked(chrome.storage.session.get).mockImplementationOnce(async () => ({
      "activeRequest:stale": { version: 1, expiresAt: Date.now() + 60_000 }
    }));
    await expect(saveVerifiedMappings("signature", [field], [entry], [
      { fieldId: "email", status: "ok", expected: entry.value, actual: entry.value }
    ], "stale")).rejects.toThrow("Preview expired");
    expect(data.get(CACHE_KEY)).toBeUndefined();
  });

  it("does not reuse a correction across reused wizard controls", async () => {
    const url = "https://example.test/steps";
    const original = { ...field, sectionHeading: "Shipping", placeholder: "Your email" };
    const signature = await formSignature(url, [original]);
    for (const change of [
      { sectionHeading: "Billing" },
      { placeholder: "Recipient email" },
      { controlKind: "combobox" as const },
      { maxLength: 8 }
    ]) {
      expect(await formSignature(url, [{ ...original, ...change }])).not.toBe(signature);
    }
  });

  it("replans split numbers when the saved phone changes", async () => {
    const url = "https://example.test/phone";
    const fields = [3, 3, 4].map((maxLength, index) => ({
      ...field, type: "tel", label: "Phone", name: "phone", id: String(index), occurrence: index, maxLength
    }));
    const options = { fields, profile: structuredClone(QA_PROFILE), url, pageLang: "en", pageTitle: "Contact" };
    const first = await createFillPlan(options);
    expect(first.entries.map((row) => row.value)).toEqual(["202", "555", "0147"]);
    await saveVerifiedMappings(first.signature, fields, first.entries, first.entries.map(({ fieldId, value }) => ({
      fieldId, status: "ok", expected: value, actual: value
    })));
    options.profile.contact.phones[0] = { label: "mobile", countryCode: "+55", number: "11987654321" };
    expect((await createFillPlan(options)).entries.every((row) => row.status !== "ready")).toBe(true);
  });

  it("does not store failed verification", async () => {
    await saveVerifiedMappings("signature", [field], [entry], [
      { fieldId: "email", status: "cleared", expected: entry.value, actual: "" }
    ]);
    expect(data.get(CACHE_KEY)).toBeUndefined();
  });

  it("keeps duplicate occurrences distinct", async () => {
    const second = { ...field, id: "email-2", occurrence: 1 };
    await saveMappings("signature", [field, second], [
      { fieldId: "email", profileKey: "contact.emails[0].value", transform: "none" },
      { fieldId: "email-2", profileKey: "custom.department", transform: "none" }
    ]);
    const mappings = await getCachedMappings("signature", [field, second]);
    expect(mappings?.map((item) => item.profileKey)).toEqual([
      "contact.emails[0].value",
      "custom.department"
    ]);
  });

  it("reuses a correction on reload without retaining labels or suppressing other fields", async () => {
    const url = "https://example.test/contact";
    const fieldsFor = (documentId: string) => ["Reference for Example Labs", "Email"].map((label, index) => ({
      ...field, id: documentId + index, name: "field" + index, type: "text",
      formKey: documentId + ":contact", label,
      ref: {
        frameId: 0, documentId, formKey: "contact", localId: String(index), occurrence: 0,
        locator: { formKey: "contact", tag: "input", occurrence: 0 }
      }
    }));
    const fields = fieldsFor("first-load");
    const signature = await formSignature(url, fields);
    await saveMappings(signature, fields, [
      { fieldId: fields[0]!.id, profileKey: "work.company", transform: "none" }
    ]);
    expect(JSON.stringify(data.get(CACHE_KEY))).not.toContain("Example Labs");
    const next = fieldsFor("second-load");
    const plan = await createFillPlan({ fields: next, url, profile: QA_PROFILE, pageLang: "en", pageTitle: "" });
    expect(plan.entries.map((row) => row.value)).toEqual(["Example Labs", entry.value]);
    expect(await formSignature("https://other.test/contact", next)).not.toBe(signature);
    expect(await formSignature("about:srcdoc", fields)).not.toBe(await formSignature("about:srcdoc", next));
  });

  it("ignores unavailable or malformed mapping storage", async () => {
    data.set(CACHE_KEY, [null, { version: 2, mappings: [null] }]);
    await expect(getCachedMappings("signature", [field])).resolves.toBeNull();
    vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error("unavailable"));
    await expect(getCachedMappings("signature", [field])).resolves.toBeNull();
  });
});
