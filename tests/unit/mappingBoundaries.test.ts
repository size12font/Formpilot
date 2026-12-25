import { describe, expect, it, vi } from "vitest";
import { createFillPlan, recomputePlanEntry } from "@/background/mappingEngine";
import { extractFields } from "@/content/extractor";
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
  it("uses the explicitly primary record for each group, including split phone boxes", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.unshift({ label: "work", value: "alternate@example.invalid" });
    profile.contact.phones.unshift({ label: "work", countryCode: "+351", number: "912345678" });
    profile.addresses.unshift({ label: "work", street: "Office", city: "Lisbon", country: "PT", postalCode: "1000" });
    profile.addresses[1]!.postalCode = "";
    const result = await entries([
      { label: "Email" },
      { type: "tel", autocomplete: "tel-country-code", maxLength: 3 },
      ...[3, 3, 4].map((maxLength) => ({ type: "tel", label: "Phone", maxLength })),
      { autocomplete: "address-line1" },
      { label: "City" },
      { label: "Country", options: [{ value: "US", text: "United States" }] },
      { label: "Postal code" }
    ], profile);
    expect(result.map((row) => row.value)).toEqual([
      "avery.example@example.com", "1", "202", "555", "0147",
      "123 Example Street", "Testville", "United States", ""
    ]);
    expect(result.slice(0, -1).every((row) => row.profileKey.includes("[1]"))).toBe(true);
  });

  it("keeps legacy first-record defaults but abstains on conflicting primary flags", async () => {
    const profile = structuredClone(QA_PROFILE);
    profile.contact.emails.push({ label: "work", value: "second@example.invalid", primary: true });
    const fields = [{ autocomplete: "email" }];
    expect((await entries(fields, profile))[0]?.status).toBe("low-confidence");
    for (const email of profile.contact.emails) delete email.primary;
    expect((await entries(fields, profile))[0]?.value).toBe("avery.example@example.com");
  });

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

  it("leaves inconsistent accessible names and field types for review", async () => {
    const result = await entries([
      { label: "First name / Last name" },
      { label: "First name / Full name" },
      { label: "First name", type: "email" },
      { label: "Email / Phone" },
      { label: "Company", placeholder: "First name" }
    ]);
    expect(result.map((entry) => entry.status)).toEqual(Array(5).fill("low-confidence"));
  });

  it("allows name hints to refine a generic name but rejects unrelated tokens and field types", async () => {
    const result = await entries([
      { label: "Name", autocomplete: "given-name" },
      { label: "Name", autocomplete: "family-name" },
      { label: "Name", autocomplete: "email" },
      { label: "Name *", autocomplete: "bday" },
      { label: "Email", type: "tel" },
      { label: "First name", type: "url" },
      { label: "Company", type: "date" }
    ]);
    expect(result.map((row) => row.value)).toEqual(["Avery", "Example", "", "", "", "", ""]);
  });

  it("keeps ambiguous document questions and section headings from exposing IDs", async () => {
    const result = await entries([
      { label: "Do you have a passport?" },
      { label: "Reference", sectionHeading: "Passport number" },
      { label: "Reason", nearbyText: "Tax ID" },
      { label: "Country of birth" },
      { label: "Passport issuing country" },
      { label: "Passport number" },
      { label: "Tax ID" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual([
      "", "", "", "", "United States", "TEST-PASSPORT-001", "TEST-TAX-ID-001"
    ]);
  });

  it("requires a direct document request from each label attached to the field", async () => {
    const result = await entries([
      { label: "Do you have a passport number?" },
      { label: "Tax ID of spouse" },
      { label: "Comments", placeholder: "Tax ID" },
      { label: "Comments / Passport number" },
      { label: "Enter your passport number (required)" },
      { label: "Tax ID / Tax number" }
    ]);
    expect(result.map((row) => row.value)).toEqual([
      "", "", "", "", "TEST-PASSPORT-001", "TEST-TAX-ID-001"
    ]);
  });

  it("does not propose the same passport number in an adjacent unlabelled box", async () => {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 120, 20));
    try {
      document.body.innerHTML = '<label>Passport number<input></label><input>';
      const fields = extractFields();
      expect(fields[1]).toMatchObject({ label: "Passport number", inferredLabel: true });
      expect((await entries(fields)).map((row) => row.value)).toEqual(["TEST-PASSPORT-001", ""]);
    } finally {
      document.body.replaceChildren();
      vi.restoreAllMocks();
    }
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

  it("keeps city identifiers and address line 2 ahead of a generic address hint", async () => {
    const result = await entries([
      { name: "shippingCity", label: "City", autocomplete: "address-level2", nearbyText: "Address" },
      { label: "Street", autocomplete: "street-address", nearbyText: "Address" },
      { label: "Street address line 2", autocomplete: "address-line2" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["Testville", "123 Example Street", "Unit QA"]);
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

  it("splits only a complete national number that fits every box", async () => {
    const boxes = (sizes: number[]) => sizes.map((maxLength) => ({ type: "tel", label: "Phone", maxLength }));
    const valid = await entries(boxes([3, 3, 4]));
    expect(valid.map((entry) => entry.value)).toEqual(["202", "555", "0147"]);
    for (const widths of [[3, 3, 3], [2, 4, 4], [3, 3, 3, 4]]) {
      const result = await entries(boxes(widths));
      expect(result.every((entry) => entry.status !== "ready")).toBe(true);
    }
    const profile = structuredClone(QA_PROFILE);
    profile.contact.phones[0] = { label: "mobile", countryCode: "+55", number: "11987654321" };
    const tooLong = await entries(boxes([3, 3, 4]), profile);
    expect(tooLong.every((entry) => entry.status !== "ready")).toBe(true);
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

  it("distinguishes birthplaces and unrelated questions from a request for a date", async () => {
    const result = await entries([
      { label: "City of birth" },
      { label: "Birth certificate number" },
      { label: "Comments", sectionHeading: "Date of birth" },
      { label: "Date of birth", inferredLabel: true },
      { label: "Reference", placeholder: "Country of birth" },
      { label: "Date of birth", type: "date" },
      { label: "Data de nascimento", placeholder: "DD/MM/YYYY" }
    ]);
    expect(result.map((row) => row.value)).toEqual(["Example City", "", "", "", "", "1990-04-15", "15/04/1990"]);
  });

  it("offers only the requested part of a birthday and declines contradictory hints", async () => {
    const result = await entries([
      { label: "Day of birth" },
      { label: "Birth month", tag: "select", options: [{ value: "3", text: "April" }] },
      { label: "Year of birth (optional)", type: "number" },
      { label: "Birth year", autocomplete: "bday-month" },
      { label: "Month", autocomplete: "bday-day" },
      { label: "Date of birth", autocomplete: "bday-day" },
      { label: "Date of birth", placeholder: "YYYY" },
      { label: "Month" }
    ]);
    expect(result.map((row) => row.value)).toEqual(["15", "April", "1990", "", "", "15", "1990", ""]);
    expect(result[1]?.selectedOptionValue).toBe("3");
  });

  it("limits a birthday to the part requested in a label or field identifier", async () => {
    const result = await entries([
      { label: "DOB (DD)" },
      { label: "Date of birth (MM)" },
      { label: "Date of birth: YYYY" },
      { label: "Date of birth", name: "birthMonth" },
      { label: "Date of birth", domId: "dob_year" },
      { label: "Birthday", placeholder: "MM (required)" }
    ]);
    expect(result.map((row) => row.value)).toEqual(["15", "4", "1990", "4", "1990", "4"]);
  });

  it("keeps partial and contradictory birthday masks manual", async () => {
    const result = await entries([
      { label: "DOB", placeholder: "MM/YYYY" },
      { label: "DOB (DD/MM)" },
      { label: "DOB", placeholder: "MMYYYY" },
      { label: "Date of birth (YY)" },
      { label: "Birth month", placeholder: "MM/DD/YYYY" },
      { label: "DOB (YYYY-MM-DD)", autocomplete: "bday-year" },
      { label: "DOB (MM/DD/YYYY)", placeholder: "DD/MM/YYYY" },
      { label: "DOB (MM)", type: "date" }
    ]);
    expect(result.every((row) => row.status === "low-confidence" && row.value === "")).toBe(true);
  });

  it("reads the full date hint before matching a month and day", async () => {
    const result = await entries([
      { autocomplete: "bday", placeholder: "YYYY-MM-DD" },
      { autocomplete: "bday", placeholder: "MM/DD/YYYY" },
      { label: "DOB (DD/MM/YYYY)" },
      { label: "Birthday", type: "date", placeholder: "DD/MM/YYYY" }
    ]);
    expect(result.map((entry) => entry.value)).toEqual(["1990-04-15", "04/15/1990", "15/04/1990", "1990-04-15"]);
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
