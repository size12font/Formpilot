import { afterEach, describe, expect, it, vi } from "vitest";
import { createFillPlan, recomputePlanEntry } from "@/background/mappingEngine";
import { bestFuzzyOption } from "@/shared/fuzzy";
import { QA_PROFILE } from "@/shared/qaProfile";
import type { FieldDescriptor } from "@/shared/types";

const select: FieldDescriptor = {
  id: "field", frameId: 0, tag: "select", controlKind: "native-select",
  label: "Country", nearbyText: "", sectionHeading: null,
  bbox: { x: 0, y: 0, w: 100, h: 20 },
  options: [{ value: "de", text: "Deutschland" }, { value: "us", text: "Vereinigte Staaten" }]
};

describe("option resolution", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("resolves manual corrections against the page options", () => {
    const correction = { profileKey: "addresses[0].country", transform: "none" } as const;
    expect(recomputePlanEntry(select, QA_PROFILE, "de", correction))
      .toMatchObject({ status: "ready", value: "Vereinigte Staaten", selectedOptionValue: "us" });
    expect(recomputePlanEntry({ ...select, options: [] }, QA_PROFILE, "de", correction))
      .toMatchObject({ status: "unresolved-option" });
  });

  it("keeps conflicting country aliases unresolved", () => {
    const options = [{ value: "usa", text: "United States" }, { value: "us", text: "USA" }];
    const result = recomputePlanEntry({ ...select, options }, QA_PROFILE, "en", {
      profileKey: "addresses[0].country", transform: "select:match-option"
    });
    expect(result.status).toBe("unresolved-option");
    expect(result.selectedOptionValue).toBeUndefined();
  });

  it("uses the same option for preview and fill when a model suggests a different value", async () => {
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create: async () => ({
        prompt: async () => [{
          fieldId: "field", profileKey: "addresses[0].country", selectedOptionValue: "de",
          transform: "select:match-option", confidence: 1
        }]
      })
    });
    const plan = await createFillPlan({
      profile: QA_PROFILE, fields: [select], url: "https://example.test/",
      pageLang: "de", pageTitle: "Contact"
    });
    expect(plan.entries[0]).toMatchObject({ value: "Vereinigte Staaten", selectedOptionValue: "us" });
  });

  it("does not infer a selection from a substring or two equally good matches", () => {
    expect(bestFuzzyOption("Male", [{ value: "F", text: "Female" }])).toBeNull();
    expect(bestFuzzyOption("CA", [{ value: "US", text: "United States of America" }])).toBeNull();
    expect(bestFuzzyOption("Lisbon", [
      { value: "pt", text: "Lisbon" }, { value: "us", text: "Lisbon" }
    ])).toBeNull();
  });
});
