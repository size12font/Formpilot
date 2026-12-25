import { z } from "zod";
import type { Profile, ProfileField } from "./types";

const labelled = { label: z.string(), primary: z.boolean().optional() };
const optionalText = z.string().optional();
const isoDate = z.string().date();

// Keep older files readable even when a date needs manual correction.
// Native date inputs cannot display invalid calendar dates or year zero.
export function isProfileDate(value: string | undefined): boolean {
  return !value || (!value.startsWith("0000-") && isoDate.safeParse(value).success);
}

const customFields = z.array(z.object({
  key: z.string().trim().min(1),
  label: z.string(),
  value: z.string()
}).strict()).refine((items) => new Set(items.map((item) => item.key)).size === items.length);

// Reject unknown fields rather than silently dropping them on the next save.
const profileSchema = z.object({
  version: z.literal(1),
  identity: z.object({
    givenName: z.string(), familyName: z.string(), middleName: optionalText,
    dateOfBirth: optionalText, gender: optionalText, nationality: optionalText,
    placeOfBirth: optionalText
  }).strict(),
  contact: z.object({
    emails: z.array(z.object({ ...labelled, value: z.string() }).strict()),
    phones: z.array(z.object({ ...labelled, countryCode: z.string(), number: z.string() }).strict())
  }).strict(),
  addresses: z.array(z.object({
    ...labelled, street: z.string(), streetNumber: optionalText, line2: optionalText,
    city: z.string(), region: optionalText, postalCode: z.string(), country: z.string()
  }).strict()),
  documents: z.object({
    passportNumber: optionalText, passportExpiry: optionalText, passportIssuingCountry: optionalText,
    nationalId: optionalText, taxId: optionalText, driversLicense: optionalText
  }).strict().optional(),
  work: z.object({ company: optionalText, jobTitle: optionalText, website: optionalText }).strict().optional(),
  custom: customFields
}).strict();

export function parseProfile(input: unknown): Profile {
  const result = profileSchema.safeParse(input);
  if (!result.success) throw new Error("Invalid FormPilot profile.");
  return result.data as Profile;
}

export const EMPTY_PROFILE: Profile = {
  version: 1,
  identity: {
    givenName: "",
    familyName: ""
  },
  contact: {
    emails: [{ label: "primary", value: "", primary: true }],
    phones: [{ label: "mobile", countryCode: "", number: "", primary: true }]
  },
  addresses: [
    {
      label: "home",
      street: "",
      city: "",
      postalCode: "",
      country: "",
      primary: true
    }
  ],
  custom: []
};

export function cloneEmptyProfile(): Profile {
  return JSON.parse(JSON.stringify(EMPTY_PROFILE)) as Profile;
}

// Keep the editor and preview in sync even when several records share a label.
export function recordSuffix(label: string, index: number, total: number): string {
  if (total === 1) return "";
  return ` ${index + 1}${label.trim() ? ` (${label.trim()})` : ""}`;
}

// Earlier profiles used the first record without marking it primary.
// Conflicting markers leave the choice to the user.
export function primaryIndex(records: Array<{ primary?: boolean }>): number | null {
  const index = records.findIndex((record) => record.primary);
  if (index < 0) return 0;
  return records.some((record, i) => i !== index && record.primary) ? null : index;
}

export function flattenProfile(profile: Profile): ProfileField[] {
  const fields: ProfileField[] = [];
  const push = (key: string, label: string, value: unknown) => {
    if (typeof value === "string" && value.trim() !== "") {
      fields.push({ key, label, value });
    }
  };

  push("identity.givenName", "Given name", profile.identity.givenName);
  push("identity.familyName", "Family name", profile.identity.familyName);
  push("identity.middleName", "Middle name", profile.identity.middleName);
  if (isProfileDate(profile.identity.dateOfBirth)) {
    push("identity.dateOfBirth", "Date of birth", profile.identity.dateOfBirth);
  }
  push("identity.gender", "Gender", profile.identity.gender);
  push("identity.nationality", "Nationality", profile.identity.nationality);
  push("identity.placeOfBirth", "Place of birth", profile.identity.placeOfBirth);

  profile.contact.emails.forEach((email, index, emails) => {
    const suffix = recordSuffix(email.label, index, emails.length);
    push(`contact.emails[${index}].value`, suffix ? `Email${suffix}` : `${email.label} email`, email.value);
  });
  profile.contact.phones.forEach((phone, index, phones) => {
    const number = phone.number.trim();
    if (!number) return;
    const code = phone.countryCode.trim();
    const suffix = recordSuffix(phone.label, index, phones.length);
    push(
      `contact.phones[${index}].number`,
      suffix ? `Phone number${suffix}` : `${phone.label} phone`,
      number.startsWith("+") ? number : `${code}${number}`
    );
    push(
      `contact.phones[${index}].countryCode`,
      suffix ? `Phone country code${suffix}` : `${phone.label} phone country code`,
      number.startsWith("+") && !number.startsWith(code) ? "" : code
    );
  });

  profile.addresses.forEach((address, index, addresses) => {
    const prefix = `addresses[${index}]`;
    const suffix = recordSuffix(address.label, index, addresses.length);
    const label = suffix ? `Address${suffix}` : address.label;
    push(`${prefix}.street`, `${label} street`, address.street);
    push(`${prefix}.streetNumber`, `${label} street number`, address.streetNumber);
    push(`${prefix}.line2`, `${label} address line 2`, address.line2);
    push(`${prefix}.city`, `${label} city`, address.city);
    push(`${prefix}.region`, `${label} region`, address.region);
    push(`${prefix}.postalCode`, `${label} postal code`, address.postalCode);
    push(`${prefix}.country`, `${label} country`, address.country);
  });

  if (profile.documents) {
    push("documents.passportNumber", "Passport number", profile.documents.passportNumber);
    if (isProfileDate(profile.documents.passportExpiry)) {
      push("documents.passportExpiry", "Passport expiry", profile.documents.passportExpiry);
    }
    push(
      "documents.passportIssuingCountry",
      "Passport issuing country",
      profile.documents.passportIssuingCountry
    );
    push("documents.nationalId", "National ID", profile.documents.nationalId);
    push("documents.taxId", "Tax ID", profile.documents.taxId);
    push("documents.driversLicense", "Driver's license", profile.documents.driversLicense);
  }

  if (profile.work) {
    push("work.company", "Company", profile.work.company);
    push("work.jobTitle", "Job title", profile.work.jobTitle);
    push("work.website", "Website", profile.work.website);
  }

  profile.custom.forEach((item) => {
    push(`custom.${item.key}`, item.label || item.key, item.value);
  });

  return fields;
}

export function getProfileValue(profile: Profile, key: string): string | undefined {
  return flattenProfile(profile).find((field) => field.key === key)?.value;
}

export function profileKeys(profile: Profile): string[] {
  return flattenProfile(profile).map((field) => field.key);
}
