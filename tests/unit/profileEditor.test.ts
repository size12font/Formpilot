import { describe, expect, it } from "vitest";
import { patchFirst } from "../../src/options/profileArray";
import type { Profile } from "../../src/shared/types";

const profile: Profile = {
  version: 1,
  identity: { givenName: "Ada", familyName: "Lovelace" },
  contact: {
    emails: [
      { label: "primary", value: "ada@example.com", primary: true },
      { label: "work", value: "ada@work.example", primary: false }
    ],
    phones: [
      { label: "mobile", countryCode: "+44", number: "111", primary: true },
      { label: "work", countryCode: "+1", number: "222", primary: false }
    ]
  },
  addresses: [
    {
      label: "home",
      street: "First Street",
      city: "London",
      postalCode: "N1",
      country: "GB",
      primary: true
    },
    {
      label: "work",
      street: "Second Street",
      line2: "Floor 3",
      city: "London",
      region: "Greater London",
      postalCode: "EC1",
      country: "GB",
      primary: false
    }
  ],
  custom: []
};

describe("profile editor multi-value fields", () => {
  it("updates only index zero and retains every secondary entry verbatim", () => {
    const secondaryEmail = structuredClone(profile.contact.emails[1]);
    const secondaryPhone = structuredClone(profile.contact.phones[1]);
    const secondaryAddress = structuredClone(profile.addresses[1]);

    const emails = patchFirst(profile.contact.emails, {
      label: "primary",
      value: "",
      primary: true
    }, { value: "new@example.com" });
    const phones = patchFirst(profile.contact.phones, {
      label: "mobile",
      countryCode: "+1",
      number: "",
      primary: true
    }, { number: "999" });
    const addresses = patchFirst(profile.addresses, {
      label: "home",
      street: "",
      city: "",
      postalCode: "",
      country: "US",
      primary: true
    }, { city: "Seoul" });

    expect(emails[0]?.value).toBe("new@example.com");
    expect(phones[0]?.number).toBe("999");
    expect(addresses[0]?.city).toBe("Seoul");
    expect(emails[1]).toEqual(secondaryEmail);
    expect(phones[1]).toEqual(secondaryPhone);
    expect(addresses[1]).toEqual(secondaryAddress);
  });

  it("creates a valid primary entry when an imported array is empty", () => {
    expect(patchFirst([], { label: "primary", value: "", primary: true }, { value: "a@b.com" }))
      .toEqual([{ label: "primary", value: "a@b.com", primary: true }]);
    expect(patchFirst([], {
      label: "mobile",
      countryCode: "+1",
      number: "",
      primary: true
    }, { number: "555" })).toEqual([
      { label: "mobile", countryCode: "+1", number: "555", primary: true }
    ]);
    expect(patchFirst([], {
      label: "home",
      street: "",
      city: "",
      postalCode: "",
      country: "US",
      primary: true
    }, { city: "Seoul" })).toEqual([{
      label: "home",
      street: "",
      city: "Seoul",
      postalCode: "",
      country: "US",
      primary: true
    }]);
  });

  it("preserves secondary entries through import, edit, and save serialization", () => {
    const imported = JSON.parse(JSON.stringify(profile)) as Profile;
    imported.contact.emails = patchFirst(imported.contact.emails, imported.contact.emails[0]!, {
      value: "edited@example.com"
    });
    imported.contact.phones = patchFirst(imported.contact.phones, imported.contact.phones[0]!, {
      countryCode: "+82"
    });
    imported.addresses = patchFirst(imported.addresses, imported.addresses[0]!, {
      postalCode: "04524"
    });
    const saved = JSON.parse(JSON.stringify(imported)) as Profile;

    expect(saved.contact.emails.slice(1)).toEqual(profile.contact.emails.slice(1));
    expect(saved.contact.phones.slice(1)).toEqual(profile.contact.phones.slice(1));
    expect(saved.addresses.slice(1)).toEqual(profile.addresses.slice(1));
  });
});
