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

  it("requires the country name and submitted country code to agree", () => {
    for (const option of [{ value: "CA", text: "United States" }, { value: "US", text: "Canada" }]) {
      const result = recomputePlanEntry({ ...select, options: [option] }, QA_PROFILE, "en", {
        profileKey: "addresses[0].country", transform: "select:match-option"
      });
      expect(result.status).toBe("unresolved-option");
      expect(result.selectedOptionValue).toBeUndefined();
    }
  });

  it("checks localised labels before trusting an internal country code", () => {
    const correction = { profileKey: "addresses[0].country", transform: "none" } as const;
    for (const text of ["Alemanha", "Unknown"]) {
      const options = [{ value: "US", text }];
      expect(recomputePlanEntry({ ...select, options }, QA_PROFILE, "pt-PT", correction))
        .toMatchObject({ status: "unresolved-option" });
    }
    const options = [{ value: "123", text: "Estados Unidos" }];
    expect(recomputePlanEntry({ ...select, options }, QA_PROFILE, "pt-PT", correction))
      .toMatchObject({ status: "ready", selectedOptionValue: "123" });
  });

  it("does not let a hidden option key override a different displayed answer", () => {
    for (const [profileKey, value, text] of [
      ["identity.gender", "Non-binary", "Female"],
      ["custom.department", "Quality Assurance", "Sales"],
      ["contact.emails[0].value", "avery.example@example.com", "other@example.com"],
      ["addresses[0].city", "Testville", "Springfield"],
      ["work.company", "Example Labs", "Other Company"],
      ["identity.givenName", "Avery", ""]
    ] as const) {
      const field = { ...select, label: null, options: [{ value, text }] };
      expect(recomputePlanEntry(field, QA_PROFILE, "en", { profileKey, transform: "none" }))
        .toMatchObject({ status: "unresolved-option" });
    }
  });

  it("requires region abbreviations to agree with the address country, label and any known state code", () => {
    const profile = structuredClone(QA_PROFILE);
    const correction = { profileKey: "addresses[0].region", transform: "none" } as const;
    const choose = (value: string, text: string) => recomputePlanEntry(
      { ...select, label: "State", options: [{ value, text }] }, profile, "en", correction
    );
    expect(choose("CA", "California")).toMatchObject({ status: "ready", value: "California" });
    expect(choose("42", "California")).toMatchObject({ status: "ready", selectedOptionValue: "42" });
    expect(choose("CA", "Colorado").status).toBe("unresolved-option");
    expect(choose("CO", "California").status).toBe("unresolved-option");
    profile.addresses[0]!.country = "United States";
    profile.addresses[0]!.region = "New York";
    expect(choose("42", "NY")).toMatchObject({ status: "ready", value: "NY" });
    for (const otherCountry of ["", "AU"]) {
      profile.addresses[0]!.country = otherCountry;
      profile.addresses[0]!.region = "WA";
      expect(choose("WA", "Washington").status).toBe("unresolved-option");
    }
  });

  it("matches visible birthday labels even for zero-based and padded option values", () => {
    const correction = { profileKey: "identity.dateOfBirth", transform: "date:split-month" } as const;
    for (const text of ["April", "abril", "04"]) {
      const options = [{ value: "3", text }, { value: "4", text: "May" }];
      expect(recomputePlanEntry({ ...select, options }, QA_PROFILE, "pt-PT", correction))
        .toMatchObject({ status: "ready", value: text, selectedOptionValue: "3" });
    }
    const options = [{ value: "4", text: "May" }];
    expect(recomputePlanEntry({ ...select, options }, QA_PROFILE, "unknown_language", correction))
      .toMatchObject({ status: "unresolved-option" });
  });

  it("distinguishes punctuation that changes a custom choice", () => {
    const profile = structuredClone(QA_PROFILE);
    profile.custom[0]!.value = "C++";
    const options = [{ text: "C#", value: "cs" }];
    expect(recomputePlanEntry({ ...select, options }, profile, "en", {
      profileKey: "custom.department", transform: "none"
    })).toMatchObject({ status: "unresolved-option" });
    expect(bestFuzzyOption("C++", options, 1)).toBeNull();
    profile.custom[0]!.value = "team-a";
    expect(recomputePlanEntry({ ...select, options: [{ value: "42", text: "team_a" }] }, profile, "en", {
      profileKey: "custom.department", transform: "none"
    })).toMatchObject({ status: "unresolved-option" });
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
