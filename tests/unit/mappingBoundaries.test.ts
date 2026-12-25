import { describe, expect, it } from "vitest";
import { createFillPlan, recomputePlanEntry } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";
import type { FieldDescriptor } from "@/shared/types";

function field(patch: Partial<FieldDescriptor>, index = 0): FieldDescriptor {
  return {
    id: String(index), frameId: 0, tag: "input",
    label: null, nearbyText: "", sectionHeading: null,
    bbox: { x: 0, y: 0, w: 100, h: 20 },
    ...patch
  };
}

async function entries(fields: Partial<FieldDescriptor>[], profile = QA_PROFILE) {
  const plan = await createFillPlan({
    fields: fields.map(field), profile, pageLang: "en",
    pageTitle: "Contact", url: "https://example.test/"
  });
  return plan.entries;
}

describe("deterministic field matching", () => {
  it("gives specific labels priority over general names and neighboring fields", async () => {
    const result = await entries([
      { label: "Given name", nearbyText: "Email" },
      { label: "Family name", sectionHeading: "Company details" },
      { label: "Middle name" },
      { label: "Street number" },
      { label: "Full name" },
      { label: "Company website", type: "url" },
      { label: "Place of birth" },
      { name: "lastName" },
      { label: "Company email" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual([
      "Avery", "Example", "Rowan", "123", "Avery Rowan Example",
      "https://example.com", "Example City", "Example", "avery.example@example.com"
    ]);
  });

  it("does not use a street number for a missing street or a full name for a missing surname", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.addresses[0]!.street = "";
    profile.identity.familyName = "";
    const result = await entries([
      { label: "Street" },
      { label: "Street", autocomplete: "address-line1" },
      { label: "Last name", autocomplete: "family-name" },
      { label: "Last name", autocomplete: "given-name" }
    ], profile);
    expect(result.every((entry) => entry.status === "low-confidence" && entry.value === "")).toBe(true);
  });

  it("leaves conflicts and unsupported phone parts for review", async () => {
    const result = await entries([
      { label: "Email", autocomplete: "given-name" },
      { label: "Phone", autocomplete: "email" },
      { label: "Street number", autocomplete: "address-line1" },
      { type: "tel", autocomplete: "tel-extension" }
    ]);
    expect(result.map((entry) => entry.status)).toEqual(Array(4).fill("low-confidence"));
  });

  it("ignores prototype names in malformed autocomplete attributes", async () => {
    const result = await entries([
      { label: "Email", autocomplete: "constructor" },
      { label: "City", autocomplete: "__proto__" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["avery.example@example.com", "Testville"]);
  });

  it("keeps a genuine city next to a street under an address heading", async () => {
    const result = await entries([
      { label: "City", sectionHeading: "Address", autocomplete: "address-level2" },
      { label: "Street", sectionHeading: "Address", autocomplete: "address-line1" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["Testville", "123 Example Street"]);
  });

  it("uses the complete national number after a country calling code", async () => {
    const result = await entries([
      { type: "tel", autocomplete: "section-contact tel-country-code", label: "Country code" },
      { type: "tel", autocomplete: "section-contact tel-national", label: "Phone" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["1", "2025550147"]);
  });

  it("does not split three independent phone fields", async () => {
    const result = await entries(["Home", "Work", "Mobile"].map((label) => ({
      type: "tel", label, autocomplete: "tel"
    })));
    expect(result.map((entry) => entry.transform)).toEqual(Array(3).fill("phone:national"));
  });

  it("uses explicit birthday tokens and honors the requested date order", async () => {
    const result = await entries([
      { autocomplete: "bday-day" },
      { autocomplete: "bday-month" },
      { autocomplete: "bday-year" },
      { autocomplete: "bday", placeholder: "DD/MM/YYYY" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["15", "4", "1990", "15/04/1990"]);
  });

  it("does not roll invalid dates forward", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.identity.dateOfBirth = "2001-02-29";
    const result = await entries([{ autocomplete: "bday" }], profile);
    expect(result[0]).toMatchObject({ status: "low-confidence", value: "" });
  });

  it("uses digits for compact phones and never proposes partial email addresses", async () => {
    const result = await entries([
      { type: "tel", autocomplete: "tel", maxLength: 10 },
      { type: "email", maxLength: 8 }
    ]);
    expect(result[0]).toMatchObject({ status: "ready", value: "2025550147" });
    expect(result[1]).toMatchObject({ status: "low-confidence", value: "", warning: "too-long" });
  });

  it("leaves page pattern validation to the browser", async () => {
    const [result] = await entries([{ label: "City", pattern: "[" }]);
    expect(result).toMatchObject({ status: "ready", value: "Testville" });
    expect(result?.warning).toBeUndefined();
  });

  it("never inserts a full name for a different or unavailable profile key", () => {
    const result = recomputePlanEntry(field({}), QA_PROFILE, "en", {
      profileKey: "work.company", transform: "name:full"
    });
    expect(result.value).toBe("Example Labs");
  });
});
