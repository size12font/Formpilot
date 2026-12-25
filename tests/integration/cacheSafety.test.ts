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

  it("marks only explicit corrections as saved matches in the preview", async () => {
    const options = { fields: [field], profile: QA_PROFILE, url: "https://example.test/", pageLang: "en", pageTitle: "" };
    const { signature } = await createFillPlan(options);
    await saveMappings(signature, [field], [entry], "verified-auto");
    expect((await createFillPlan(options)).entries[0]?.savedMatch).toBeUndefined();
    await saveMappings(signature, [field], [entry], "manual");
    expect((await createFillPlan(options)).entries[0]?.savedMatch).toBe(true);
    expect((await createFillPlan({ ...options, fields: [{ ...field, currentValue: "prefilled" }] }))
      .entries[0]?.savedMatch).toBeUndefined();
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

  it("moves automatic suggestions to a new primary while keeping explicit secondary choices", async () => {
    const fields = [field, { ...field, id: "alternate", occurrence: 1 }];
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "work", value: "other@example.invalid" });
    const options = { fields, profile, url: "https://example.test/contact", pageLang: "en", pageTitle: "" };
    const first = await createFillPlan(options);
    await saveVerifiedMappings(first.signature, fields, [entry], [
      { fieldId: field.id, status: "ok", expected: entry.value, actual: entry.value }
    ]);
    await saveMappings(first.signature, fields, [
      { fieldId: "alternate", profileKey: entry.profileKey, transform: "none" }
    ]);
    profile.contact.emails[0]!.primary = false;
    profile.contact.emails[1]!.primary = true;
    expect((await createFillPlan(options)).entries.map((row) => row.value)).toEqual([
      "other@example.invalid", entry.value
    ]);
  });

  it("checks older verified guesses against today's rules and preserves deliberate corrections", async () => {
    const fields = ["Reference", "Office"].map((label, i) => ({
      ...field, label, type: "text", id: String(i), name: "question", occurrence: i
    }));
    const options = { fields, profile: QA_PROFILE, url: "https://example.test/contact", pageLang: "en", pageTitle: "" };
    const signature = await formSignature(options.url, fields);
    await saveMappings(signature, fields, [
      { fieldId: "0", profileKey: "documents.taxId", transform: "none" }
    ], "verified-auto");
    await saveMappings(signature, fields, [
      { fieldId: "1", profileKey: "work.company", transform: "none" }
    ]);
    expect((await createFillPlan(options)).entries.map((row) => row.value)).toEqual(["", "Example Labs"]);
  });

  it("only asks the on-device model about unmatched fields in a partially remembered form", async () => {
    const fields = [field, { ...field, id: "department", name: "team", type: "text", label: "Department" }];
    const options = { fields, profile: QA_PROFILE, url: "https://example.test/contact", pageLang: "en", pageTitle: "" };
    const signature = await formSignature(options.url, fields);
    await saveMappings(signature, fields, [entry]);
    const prompt = vi.fn(async (_input: string) => [
      { fieldId: "department", profileKey: "custom.department", confidence: 1 }
    ]);
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available", create: async () => ({ prompt })
    });
    try {
      const plan = await createFillPlan(options);
      expect(plan.entries.map((row) => row.value)).toEqual([entry.value, "Quality Assurance"]);
      expect(JSON.parse(prompt.mock.calls[0]![0]).fields.map((item: FieldDescriptor) => item.id))
        .toEqual(["department"]);
    } finally {
      vi.unstubAllGlobals();
    }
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
      { nearbyText: "Alternate recipient" },
      { inferredLabel: true },
      { controlKind: "combobox" as const },
      { maxLength: 8 }
    ]) {
      expect(await formSignature(url, [{ ...original, ...change }])).not.toBe(signature);
    }
  });

  it("limits an embedded correction to its host site and a known frame origin", async () => {
    const frameOrigin = "https://forms.test";
    const topOrigin = "https://one.test";
    const embedded = (documentId: string): FieldDescriptor => ({
      ...field, frameId: 1, type: "text", name: "ref", label: "Reference",
      ref: {
        documentId, frameId: 1, formKey: "contact", localId: "0", occurrence: 0,
        locator: { formKey: "contact", tag: "input", occurrence: 0 }
      }
    });
    const options = {
      url: frameOrigin + "/widget", profile: QA_PROFILE, pageLang: "en", pageTitle: "Contact",
      frameOrigin, topOrigin
    };
    const original = [embedded("initial")];
    const correction = [{ fieldId: field.id, profileKey: "work.company", transform: "none" as const }];
    const plan = await createFillPlan({ ...options, fields: original });
    await saveMappings(plan.signature, original, correction);
    expect(JSON.stringify(data.get(CACHE_KEY))).not.toContain("forms.test");
    const reload = { ...options, fields: [embedded("reload")] };
    expect((await createFillPlan(reload)).entries[0]?.value).toBe("Example Labs");
    expect((await createFillPlan({ ...reload, topOrigin: "https://two.test" })).entries[0]?.value).toBe("");

    for (const untrusted of [
      { frameOrigin: "null" }, { frameOrigin: undefined }, { frameOrigin: "https://changed.test" },
      { topOrigin: "null" }, { topOrigin: undefined }
    ]) {
      const first = await createFillPlan({ ...options, fields: original, ...untrusted });
      const next = await createFillPlan({ ...reload, ...untrusted });
      expect(next.signature).not.toBe(first.signature);
      expect(next.entries[0]?.value).toBe("");
    }
  });

  it("recomputes a repeated wizard question when only the adjacent instruction changes", async () => {
    const fields = [{ ...field, type: "text", name: "input", label: "Your answer", nearbyText: "Company" }];
    const options = { fields, url: "https://example.test/wizard", profile: QA_PROFILE, pageLang: "en", pageTitle: "" };
    const first = await createFillPlan(options);
    expect(first.entries[0]?.value).toBe("Example Labs");
    await saveVerifiedMappings(first.signature, fields, first.entries, [
      { fieldId: field.id, status: "ok", expected: "Example Labs", actual: "Example Labs" }
    ]);
    fields[0]!.nearbyText = "First name";
    expect((await createFillPlan(options)).entries[0]?.value).toBe("Avery");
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
