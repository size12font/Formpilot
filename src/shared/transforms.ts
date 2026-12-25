import { parsePhoneNumberFromString } from "libphonenumber-js";
import { countryCandidates, countryIso2, countryName } from "./countries";
import { normalizeText } from "./fuzzy";
import { getProfileValue } from "./profile";
import type { FieldDescriptor, Profile, TransformName } from "./types";

export interface TransformResult {
  value: string;
  selectedOptionValue?: string;
  warning?: string;
}

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC normalizes out-of-range components into the following month.
  return date.toISOString().slice(0, 10) === match[0] ? date : null;
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}

function formatDate(value: string, transform: TransformName): string {
  const date = parseIsoDate(value);
  if (!date) return "";
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();

  switch (transform) {
    case "date:DD/MM/YYYY":
      return `${two(day)}/${two(month)}/${year}`;
    case "date:MM/DD/YYYY":
      return `${two(month)}/${two(day)}/${year}`;
    case "date:YYYY-MM-DD":
      return `${year}-${two(month)}-${two(day)}`;
    case "date:split-day":
      return String(day);
    case "date:split-month":
      return String(month);
    case "date:split-year":
      return String(year);
    default:
      return value;
  }
}

function formatPhone(value: string, transform: TransformName): string {
  const phone = parsePhoneNumberFromString(value);
  const digits = value.replace(/\D/g, "");
  if (!phone) {
    if (transform === "phone:country-code-digits") return digits;
    return value;
  }
  const nationalDigits = phone.nationalNumber.replace(/\D/g, "");
  const nationalParts =
    phone.countryCallingCode === "1" && nationalDigits.length === 10
      ? [
          nationalDigits.slice(0, 3),
          nationalDigits.slice(3, 6),
          nationalDigits.slice(6)
        ]
      : [
          nationalDigits.slice(0, 3),
          nationalDigits.slice(3, 6),
          nationalDigits.slice(6, 10),
          nationalDigits.slice(10)
        ];

  switch (transform) {
    case "phone:e164":
      return phone.number;
    case "phone:national":
      return phone.formatNational();
    case "phone:national-digits":
      return nationalDigits;
    case "phone:split-country-code":
      return `+${phone.countryCallingCode}`;
    case "phone:country-code-digits":
      return phone.countryCallingCode;
    case "phone:national-part-1":
      return nationalParts[0] ?? "";
    case "phone:national-part-2":
      return nationalParts[1] ?? "";
    case "phone:national-part-3":
      return nationalParts[2] ?? "";
    case "phone:national-part-4":
      return nationalParts[3] ?? "";
    default:
      return value;
  }
}

function initials(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function dateOptionLabels(value: string, transform: TransformName, pageLang: string): string[] {
  const labels = [value, value.padStart(2, "0")];
  if (transform !== "date:split-month") return labels;
  const month = new Date(Date.UTC(2000, Number(value) - 1, 1));
  for (const locale of new Set(["en", pageLang])) {
    try {
      for (const style of ["long", "short"] as const) {
        labels.push(month.toLocaleString(locale, { month: style, timeZone: "UTC", calendar: "gregory" }));
      }
    } catch {
      // A page may declare an invalid locale. Numeric and English labels still work.
    }
  }
  return labels;
}

function consistentCountry(value: string, option: { text: string; value: string }): boolean {
  const country = countryIso2(value);
  // Opaque option IDs are common, but a known, contradictory country is unsafe.
  return !country || [option.text, option.value].every((part) => {
    const code = countryIso2(part);
    return !code || code === country;
  });
}

export function transformProfileValue(
  profile: Profile,
  profileKey: string,
  transform: TransformName,
  field?: FieldDescriptor,
  pageLang = "en"
): TransformResult {
  const raw = getProfileValue(profile, profileKey) ?? "";
  let value = raw;
  let selectedOptionValue: string | undefined;

  if (transform.startsWith("date:")) value = formatDate(raw, transform);
  if (transform.startsWith("phone:")) value = formatPhone(raw, transform);
  if (transform === "uppercase") value = raw.toUpperCase();
  if (transform === "name:initials") value = initials(raw);
  if (transform === "country:iso2") value = countryIso2(raw);
  if (transform === "country:name-in-page-lang") value = countryName(raw, pageLang);
  if (transform === "name:full" && profileKey === "identity.givenName" && raw) {
    value = [profile.identity.givenName, profile.identity.middleName, profile.identity.familyName]
      .filter(Boolean)
      .join(" ");
  }

  if (field?.options && value) {
    const country = /\.(country|passportIssuingCountry|nationality)$/.test(profileKey);
    const splitDate = transform.startsWith("date:split-");
    const targets = country ? countryCandidates(raw, pageLang)
      : splitDate ? dateOptionLabels(value, transform, pageLang) : [value];
    const aliases = new Set(targets.map(normalizeText).filter(Boolean));
    // A month option may have a zero-based value. Match the displayed date
    // rather than the site's internal numbering (e.g. April might be "3").
    const matches = field.options.filter((option) =>
      aliases.has(normalizeText(option.text)) || (!splitDate && aliases.has(normalizeText(option.value)))
    );
    const match = matches[0];
    if (match && matches.length === 1 &&
        field.options.filter((option) => option.value === match.value).length === 1 &&
        (!country || consistentCountry(raw, match))) {
      selectedOptionValue = match.value;
      value = match.text || match.value;
    }
  }

  // The browser verifies the page's pattern. Never run page expressions here
  // or silently truncate a name, email address or part of a phone number.
  const limit = field?.maxLength;
  if (limit !== undefined && limit >= 0 && value.length > limit) {
    if (transform === "phone:national") value = value.replace(/\D/g, "");
    if (value.length > limit) return { value: "", warning: "too-long" };
  }
  return { value, ...(selectedOptionValue ? { selectedOptionValue } : {}) };
}
