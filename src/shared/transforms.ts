import { parsePhoneNumberFromString } from "libphonenumber-js";
import { consistentCountry, countryCandidates, countryIso2, countryName, usStateCode } from "./countries";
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
  if (transform === "country:iso2") value = countryIso2(raw, pageLang);
  if (transform === "country:name-in-page-lang") value = countryName(raw, pageLang);
  if (transform === "name:full" && profileKey === "identity.givenName" && raw) {
    value = [profile.identity.givenName, profile.identity.middleName, profile.identity.familyName]
      .filter(Boolean)
      .join(" ");
  }

  // An input would silently join address lines. A textarea counts CRLF as
  // one character, including when we type each character separately.
  if (field?.tag === "input" && !field.options && /[\r\n]/.test(value)) {
    return { value: "", warning: "single-line" };
  }
  if (field?.tag === "textarea" || field?.controlKind === "contenteditable") {
    value = value.replace(/\r\n?/g, "\n");
  }

  if (field?.options && value) {
    const country = /\.(country|passportIssuingCountry|nationality)$/.test(profileKey);
    const splitDate = transform.startsWith("date:split-");
    const targets = country ? countryCandidates(raw, pageLang)
      : splitDate ? dateOptionLabels(value, transform, pageLang) : [value];
    const aliases = new Set(targets.map(normalizeText).filter(Boolean));
    const region = /^addresses\[(\d+)\]\.region$/.exec(profileKey);
    const address = region && profile.addresses[Number(region[1])];
    const state = address && countryIso2(address.country, pageLang) === "US" ? usStateCode(value) : undefined;
    // An internal ID alone cannot establish the displayed answer. Only use
    // country codes when we can also confirm the translated label below.
    const matches = field.options.filter((option) => {
      if (!option.text.trim()) return false;
      if (state) return usStateCode(option.text) === state;
      return aliases.has(normalizeText(option.text)) || (country && aliases.has(normalizeText(option.value)));
    });
    const match = matches[0];
    const submittedState = state && match && usStateCode(match.value);
    if (match && matches.length === 1 &&
        field.options.filter((option) => option.value === match.value).length === 1 &&
        (!submittedState || submittedState === state) &&
        (!country || consistentCountry(raw, match, pageLang))) {
      selectedOptionValue = match.value;
      value = match.text;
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
