import { afterEach, describe, expect, it, vi } from "vitest";
import { mapFieldsWithPromptApi, promptAvailability } from "@/background/promptClient";
import { createFillPlan } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";
import type { FieldDescriptor } from "@/shared/types";

const email: FieldDescriptor = {
  id: "email", frameId: 0, tag: "input", type: "email", label: "Email",
  nearbyText: "", sectionHeading: null, bbox: { x: 0, y: 0, w: 80, h: 20 }
};
const page = { locale: "en", pageLang: "en", pageTitle: "Contact" };
const key = "contact.emails[0].value";
const answer = { fieldId: email.id, profileKey: key, confidence: 0.9 };
const never = () => new Promise<never>(() => {});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("optional on-device mapping", () => {
  it("bounds a stalled availability check before capturing a screenshot", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("LanguageModel", { availability: never });
    const result = promptAvailability(true);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(Promise.race([result, "pending"])).resolves.toBe("unavailable");
  });

  it("disposes a late session without prompting it", async () => {
    vi.useFakeTimers();
    const session = { prompt: vi.fn(), destroy: vi.fn() };
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create: () => new Promise((resolve) => setTimeout(() => resolve(session), 10_000))
    });
    const result = mapFieldsWithPromptApi([email], [key], page);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await result).toBeNull();
    expect(session.prompt).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
  });

  it("falls back for all remaining batches after one timeout", async () => {
    vi.useFakeTimers();
    const destroy = vi.fn();
    const prompt = vi.fn(never);
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available", create: async () => ({ prompt, destroy })
    });
    const fields = Array.from({ length: 32 }, (_, i) => ({ ...email, id: String(i) }));
    const plan = createFillPlan({ ...page, fields, profile: QA_PROFILE, url: "https://example.test" });
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(6_000);
    expect(destroy).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledOnce();
    expect((await plan).entries.filter((row) => row.status === "ready")).toHaveLength(32);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("excludes protected and prefilled controls, including their metadata", async () => {
    const prompt = vi.fn(async (_input: string) => [answer]);
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available", create: async () => ({ prompt })
    });
    await mapFieldsWithPromptApi([
      email,
      { ...email, id: "already-entered", currentValue: "prefilled" },
      { ...email, id: "protected", type: "password" }
    ], [key], page);
    expect(JSON.parse(prompt.mock.calls[0]![0]).fields.map((field: FieldDescriptor) => field.id))
      .toEqual([email.id]);
  });

  it("treats non-finite confidence and conflicting duplicate guesses as untrusted", async () => {
    const prompt = vi.fn()
      .mockResolvedValueOnce([{ ...answer, confidence: NaN }])
      .mockResolvedValueOnce([answer, { ...answer, profileKey: "SKIP" }]);
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available", create: async () => ({ prompt })
    });
    for (let i = 0; i < 2; i++) {
      const result = await mapFieldsWithPromptApi([email], [key], page);
      expect(result?.candidates).toMatchObject([{ fieldId: email.id, profileKey: "SKIP", confidence: 0 }]);
    }
  });

  it("never lets model guesses bypass local conflicts or suggest IDs and birthdays on unrelated fields", async () => {
    const fields = [
      { ...email, id: "conflict", autocomplete: "given-name" },
      { ...email, id: "missing", type: "text", label: "Last name" },
      { ...email, id: "unsupported", type: "tel", label: "Phone", autocomplete: "tel-extension" },
      { ...email, id: "document", type: "text", label: "Comments" },
      { ...email, id: "custom", type: "text", label: "Department" },
      { ...email, id: "birthday", type: "date", label: "Appointment date" }
    ];
    const guesses = [
      key, "identity.givenName", "contact.phones[0].number", "documents.taxId", "custom.department", "identity.dateOfBirth"
    ];
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create: async () => ({
        prompt: async () => fields.map(({ id }, i) => ({
          fieldId: id, profileKey: guesses[i], confidence: 1
        }))
      })
    });
    const profile = structuredClone(QA_PROFILE);
    profile.identity.familyName = "";
    const plan = await createFillPlan({ ...page, fields, profile, url: "https://example.test" });
    expect(plan.entries.map((row) => row.value)).toEqual(["", "", "", "", "Quality Assurance", ""]);
  });

  it("preserves a valid result if model disposal throws", async () => {
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create: async () => ({
        prompt: async () => [answer], destroy() { throw new Error("Session already closed"); }
      })
    });
    await expect(mapFieldsWithPromptApi([email], [key], page))
      .resolves.toMatchObject({ candidates: [answer] });
  });
});

describe("viewport privacy", () => {
  it("never starts a model download or captures a different active tab", async () => {
    const { captureViewport } = await import("@/background/screenshot");
    const captureVisibleTab = vi.fn();
    const create = vi.fn();
    const availability = vi.fn().mockResolvedValue("downloadable");
    vi.stubGlobal("LanguageModel", { availability, create });
    vi.stubGlobal("chrome", {
      tabs: { captureVisibleTab, query: vi.fn(async () => [{ id: 3 }]) }
    });
    const target = { id: 1, windowId: 2, active: true, url: "https://example.test/" } as chrome.tabs.Tab;
    await expect(captureViewport(target)).resolves.toBeUndefined();
    await expect(mapFieldsWithPromptApi([email], [key], page)).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
    availability.mockResolvedValue("available");
    await expect(captureViewport(target)).resolves.toBeUndefined();
    expect(captureVisibleTab).not.toHaveBeenCalled();
  });

  it("does not capture an unidentified or navigating tab", async () => {
    const { captureViewport } = await import("@/background/screenshot");
    vi.stubGlobal("LanguageModel", { availability: async () => "available" });
    const target = { id: 1, windowId: 2, active: true } as chrome.tabs.Tab;
    const captureVisibleTab = vi.fn();
    vi.stubGlobal("chrome", {
      tabs: { captureVisibleTab, query: async () => [target] }
    });
    expect(await captureViewport(target)).toBeUndefined();
    target.url = "https://example.test/";
    target.pendingUrl = "https://other.test/";
    expect(await captureViewport(target)).toBeUndefined();
    expect(captureVisibleTab).not.toHaveBeenCalled();
  });

  it("releases the captured bitmap even when a small viewport needs no resize", async () => {
    const { captureViewport } = await import("@/background/screenshot");
    const target = { id: 1, windowId: 2, active: true, url: "https://example.test/" } as chrome.tabs.Tab;
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", async () => ({ width: 320, height: 480, close }));
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("LanguageModel", { availability: async () => "available" });
    vi.stubGlobal("chrome", {
      tabs: { captureVisibleTab: async () => "data:image/jpeg;base64,AA==", query: async () => [target] }
    });
    expect(await captureViewport(target)).toBeInstanceOf(Blob);
    expect(close).toHaveBeenCalledOnce();
  });
});
