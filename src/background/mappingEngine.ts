import { getCachedMappings } from "./signatureCache";
import { mapFieldsWithPromptApi } from "./promptClient";
import { flattenProfile, primaryIndex } from "../shared/profile";
import { entryStatusForSafety, safetyDecision } from "../shared/safety";
import { formSignature } from "../shared/signature";
import { transformProfileValue } from "../shared/transforms";
import type {
  FieldDescriptor,
  FillPlan,
  FillPlanEntry,
  MappingCandidate,
  Profile,
  TransformName
} from "../shared/types";

const DATE_HINTS = new Map<string, TransformName>([
  ["yyyymmdd", "date:YYYY-MM-DD"],
  ["ddmmyyyy", "date:DD/MM/YYYY"],
  ["ttmmjjjj", "date:DD/MM/YYYY"],
  ["mmddyyyy", "date:MM/DD/YYYY"],
  ["day", "date:split-day"], ["dd", "date:split-day"], ["tt", "date:split-day"],
  ["month", "date:split-month"], ["mm", "date:split-month"],
  ["year", "date:split-year"], ["yyyy", "date:split-year"], ["jjjj", "date:split-year"]
]);
const PHONE_NATIONAL_PART_TRANSFORMS = [
  "phone:national-part-1",
  "phone:national-part-2",
  "phone:national-part-3"
] as const;

function normalizedText(...parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

function fieldText(field: FieldDescriptor): string {
  return normalizedText(
    field.autocomplete,
    field.name,
    field.domId,
    field.placeholder,
    field.label,
    field.nearbyText,
    field.sectionHeading,
    field.type
  );
}

function has(text: string, ...patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function includesAny(text: string, ...terms: string[]): boolean {
  return terms.some((term) => text.includes(term));
}

function dateTransform(field: FieldDescriptor, token: string): TransformName | null {
  let requested: TransformName | undefined;
  for (const hint of [field.label, field.placeholder, field.name, field.domId, token]) {
    // Read a whole mask before interpreting its parts. MM/YYYY, for example,
    // cannot be satisfied by either a single month or a full birthday.
    const text = normalizedText(hint).replace(/ ?[./] ?/g, " ");
    const masks = text.match(/\b(?:day|month|year|(?:dd|tt|mm|yy|jj)(?: ?(?:dd|tt|mm|yy|jj)){0,3})\b/g);
    for (const mask of masks ?? []) {
      const transform = DATE_HINTS.get(mask.replaceAll(" ", ""));
      if (!transform || (requested && requested !== transform)) return null;
      requested = transform;
    }
  }
  if (field.type === "date") return requested?.startsWith("date:split-") ? null : "date:YYYY-MM-DD";
  return requested ?? "date:YYYY-MM-DD";
}

function profileIndex(profileKey: string, prefix: string): number | null {
  const match = new RegExp(`^${prefix}\\[(\\d+)\\]\\.`).exec(profileKey);
  return match ? Number(match[1]) : null;
}

function keyForIndexedField(
  keys: string[],
  prefix: string,
  index: number,
  fieldName: string
): string | null {
  const key = `${prefix}[${index}].${fieldName}`;
  return keys.includes(key) ? key : null;
}

// Match each semantic key to one record. Never patch a missing address part
// with another address or choose between two conflicting primary markers.
function automaticKeys(profile: Profile): Map<string, string> {
  const primaries = new Map([
    ["contact.emails", primaryIndex(profile.contact.emails)],
    ["contact.phones", primaryIndex(profile.contact.phones)],
    ["addresses", primaryIndex(profile.addresses)]
  ]);
  const result = new Map<string, string>();
  for (const { key } of flattenProfile(profile)) {
    const match = /^(contact\.emails|contact\.phones|addresses)\[(\d+)\]\.(\w+)$/.exec(key);
    if (!match) result.set(key, key);
    else if (primaries.get(match[1]!) === Number(match[2])) result.set(`${match[1]}.${match[3]}`, key);
  }
  return result;
}

function isPhoneCandidate(candidate: MappingCandidate): boolean {
  return /^contact\.phones\[\d+\]\./.test(candidate.profileKey);
}

function explicitCountryCodeField(field: FieldDescriptor): boolean {
  const text = fieldText(field);
  return has(text, /\b(country code|calling code|vorwahl|prefisso|tel-country-code)\b/) ||
    has(text, /(^|\s)\+(\s|$)/);
}

function refinePhoneCandidates(
  fields: FieldDescriptor[],
  candidates: MappingCandidate[],
  keys: string[],
  profile: Profile
): MappingCandidate[] {
  const next = [...candidates];
  let index = 0;
  while (index < fields.length) {
    const start = index;
    const first = candidates[index++]!;
    if (!isPhoneCandidate(first)) continue;
    while (index < fields.length && isPhoneCandidate(candidates[index]!)) index++;

    // Only split a complete 3-3-3 or 3-3-4 national number. A fourth
    // short box is not a calling code without an explicit hint.
    const hasCode = explicitCountryCodeField(fields[start]!);
    const nationalStart = hasCode ? start + 1 : start;
    if (index - nationalStart !== 3) continue;
    const phoneIndex = profileIndex(first.profileKey, "contact\\.phones")!;
    const numberKey = keyForIndexedField(keys, "contact.phones", phoneIndex, "number");
    if (!numberKey || candidates.slice(nationalStart, index).some((part) => part.profileKey !== numberKey)) continue;
    const digits = transformProfileValue(profile, numberKey, "phone:national-digits").value;
    if (!/^\d{9,10}$/.test(digits) ||
        fields[nationalStart]!.maxLength !== 3 ||
        fields[nationalStart + 1]!.maxLength !== 3 ||
        fields[nationalStart + 2]!.maxLength !== digits.length - 6) continue;

    if (hasCode) {
      const codeKey = keyForIndexedField(keys, "contact.phones", phoneIndex, "countryCode");
      const codeLimit = fields[start]!.maxLength;
      if (!codeKey || codeLimit === undefined || codeLimit > 4 ||
          !transformProfileValue(profile, codeKey, "phone:country-code-digits", fields[start]).value) continue;
      next[start] = { ...first, profileKey: codeKey, transform: "phone:country-code-digits" };
    }

    PHONE_NATIONAL_PART_TRANSFORMS.forEach((transform, part) => {
      const target = nationalStart + part;
      next[target] = { ...candidates[target]!, transform };
    });
  }
  return next;
}

function isAddressCandidate(candidate: MappingCandidate): boolean {
  return /^addresses\[\d+\]\./.test(candidate.profileKey);
}

function genericAddressContext(field: FieldDescriptor): boolean {
  const visibleContext = field.nearbyText.toLowerCase();
  return has(visibleContext, /\b(address|adresse|住所)\b/) &&
    !has(visibleContext, /\b(city|locality|town|postal|postcode|zip|state|province|region|country)\b/);
}

function refineAddressCandidates(
  fields: FieldDescriptor[],
  candidates: MappingCandidate[],
  keys: string[]
): MappingCandidate[] {
  const next = [...candidates];
  const city = /\b(city|locality|town|stadt|citta)\b/;
  let inAddress = false;
  for (let i = 0; i + 1 < fields.length; i++) {
    const field = fields[i]!;
    const first = candidates[i]!;
    const second = candidates[i + 1]!;
    const atStart = !inAddress;
    inAddress = isAddressCandidate(first) || genericAddressContext(field);
    // Some generic two-part address blocks mislabel a street number as a
    // locality. Never replace a city confirmed by a separate field cue.
    if (!atStart || !genericAddressContext(field) || !first.profileKey.endsWith(".city") ||
        !city.test(fieldText(field)) || city.test(normalizedText(field.name, field.domId, field.placeholder)) ||
        field.options || !/\b(street|address line 1|adresse|strasse|via)\b/.test(fieldText(fields[i + 1]!))) continue;

    const addressIndex = profileIndex(first.profileKey, "addresses");
    if (addressIndex === null || second.profileKey !== `addresses[${addressIndex}].street`) continue;
    const number = keyForIndexedField(keys, "addresses", addressIndex, "streetNumber");
    next[i] = { ...first, profileKey: number ?? "SKIP", transform: "none", confidence: number ? 0.9 : 0 };
  }
  return next;
}

function refineCandidates(
  fields: FieldDescriptor[],
  candidates: MappingCandidate[],
  keys: string[],
  profile: Profile
): MappingCandidate[] {
  const scoped = new Map<string, number[]>();
  fields.forEach((field, index) => {
    const scope = `${field.ref?.documentId ?? field.frameId}:${field.formKey ?? "document"}`;
    const indexes = scoped.get(scope) ?? [];
    indexes.push(index);
    scoped.set(scope, indexes);
  });

  const next = [...candidates];
  scoped.forEach((indexes) => {
    const scopedFields = indexes.map((index) => fields[index]!).filter(Boolean);
    const scopedCandidates = indexes.map((index) => candidates[index]!).filter(Boolean);
    const refined = refineAddressCandidates(
      scopedFields,
      refinePhoneCandidates(scopedFields, scopedCandidates, keys, profile),
      keys
    );
    indexes.forEach((originalIndex, scopedIndex) => {
      const candidate = refined[scopedIndex];
      if (candidate) next[originalIndex] = candidate;
    });
  });
  return next;
}

function autocompleteFieldName(field: FieldDescriptor): string {
  const tokens = (field.autocomplete ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.findLast(
    (token) => !token.startsWith("section-") && token !== "shipping" && token !== "billing" && token !== "webauthn"
  ) ?? "";
}

function candidateFromAutocomplete(field: FieldDescriptor, token: string): MappingCandidate | null {
  const mapping: Record<string, { key: string; transform?: TransformName }> = {
    name: { key: "identity.givenName", transform: "name:full" },
    "given-name": { key: "identity.givenName" },
    "additional-name": { key: "identity.middleName" },
    "family-name": { key: "identity.familyName" },
    email: { key: "contact.emails.value" },
    tel: {
      key: "contact.phones.number",
      transform: field.type === "number" ? "phone:national-digits" : "phone:national"
    },
    "tel-country-code": { key: "contact.phones.countryCode", transform: "phone:country-code-digits" },
    "tel-national": { key: "contact.phones.number", transform: "phone:national-digits" },
    organization: { key: "work.company" },
    "organization-title": { key: "work.jobTitle" },
    url: { key: "work.website" },
    bday: { key: "identity.dateOfBirth" },
    "bday-day": { key: "identity.dateOfBirth" },
    "bday-month": { key: "identity.dateOfBirth" },
    "bday-year": { key: "identity.dateOfBirth" },
    sex: { key: "identity.gender" },
    "street-address": { key: "addresses.street" },
    "address-line1": { key: "addresses.street" },
    "address-line2": { key: "addresses.line2" },
    "address-level2": { key: "addresses.city" },
    "address-level1": { key: "addresses.region" },
    "postal-code": { key: "addresses.postalCode" },
    country: {
      key: "addresses.country",
      transform: field.options ? "select:match-option" : "country:iso2"
    },
    "country-name": {
      key: "addresses.country",
      transform: field.options ? "select:match-option" : "country:name-in-page-lang"
    }
  };
  const configured = Object.hasOwn(mapping, token) ? mapping[token] : null;
  if (!configured) return null;
  return {
    fieldId: field.id,
    profileKey: configured.key,
    transform: configured.transform ?? "none",
    confidence: 0.98
  };
}

function conflictingMatches(left: MappingCandidate, right: MappingCandidate): boolean {
  return left.profileKey !== right.profileKey ||
    (left.transform === "name:full") !== (right.transform === "name:full");
}

function directDocumentLabel(text: string): boolean {
  const label = text.replace(/^(?:(?:please )?enter )?(?:your )?/, "")
    .replace(/(?:\s*\((?:required|optional)\))?[ *:.]*$/, "");
  return /^(passport (?:number|no|issuing country|country of issue)|tax (?:id|number)|tin)$/.test(label);
}

function candidateForField(
  field: FieldDescriptor,
  keys: Map<string, string>,
  suggestion?: MappingCandidate
): MappingCandidate {
  const skip: MappingCandidate = { fieldId: field.id, profileKey: "SKIP", transform: "none", confidence: 0 };
  if (safetyDecision(field).action === "block") return skip;

  const token = autocompleteFieldName(field);
  const autocomplete = candidateFromAutocomplete(field, token);
  // Unsupported parts must not receive the whole phone number or street.
  if (!autocomplete && /^(tel-|address-|honorific-|username$|nickname$)/.test(token)) return skip;

  // Native and accessible labels can disagree. Check each source before
  // letting a high-confidence model answer or autocomplete choose a value.
  const label = normalizedText(field.label);
  const labels = label.split(/\s+\/\s+/);
  const visibleText = [...labels, normalizedText(field.placeholder)];
  const hints = visibleText
    .map((hint) => candidateFromText(field, hint))
    .filter((hint): hint is MappingCandidate => hint !== null);
  const visible = hints[0];
  if (visible && hints.some((hint) => conflictingMatches(visible, hint))) return skip;
  const genericName = /^name[ *:]*$/.test(label) &&
    ["given-name", "additional-name", "family-name", "organization"].includes(token);
  if (autocomplete && visible && !genericName && conflictingMatches(visible, autocomplete)) {
    return skip;
  }
  if ([...visibleText, normalizedText(field.name), normalizedText(field.domId)]
    .some((text) => /\b(country of birth|birth country|birth certificate)\b/.test(text))) return skip;

  // Resolve semantics before looking for a saved value. A missing family name
  // must not fall through to a different profile field.
  const candidate = autocomplete ?? visible ??
    candidateFromText(field, normalizedText(field.name, field.domId, field.type)) ??
    candidateFromText(field, normalizedText(field.nearbyText, field.sectionHeading));
  if (suggestion && (suggestion.confidence < 0.5 || suggestion.profileKey === "SKIP")) return skip;
  if (!candidate && suggestion?.transform.startsWith("phone:national-part-")) return skip;
  const match = candidate ?? suggestion;
  const profileKey = candidate ? keys.get(candidate.profileKey) : suggestion?.profileKey;
  if (!match || !profileKey) return skip;
  if (suggestion && suggestion.profileKey !== profileKey) return skip;
  if (field.type === "email" && !profileKey.startsWith("contact.emails[")) return skip;
  if (field.type === "tel" && !profileKey.startsWith("contact.phones[")) return skip;
  if (field.type === "url" && profileKey !== "work.website") return skip;
  if (field.type === "date" && profileKey !== "identity.dateOfBirth") return skip;
  // A neighbouring birthday or a model guess for an appointment date is
  // insufficient evidence. Never expand a single part to a full birthday.
  if (profileKey === "identity.dateOfBirth" || profileKey === "identity.placeOfBirth") {
    if (!autocomplete && (field.inferredLabel || !visible)) return skip;
    if (profileKey === "identity.dateOfBirth") {
      const transform = dateTransform(field, token);
      return transform ? { ...match, profileKey, transform } : skip;
    }
  }
  // An adjacent label or a question about a document is not a request for
  // its number. Require every associated label to request the same ID.
  if (profileKey.startsWith("documents.") &&
      (!visible || field.inferredLabel || !labels.every(directDocumentLabel))) return skip;
  return { ...match, profileKey };
}

function candidateFromText(field: FieldDescriptor, text: string): MappingCandidate | null {
  if (!text) return null;
  let key: string | null = null;
  let transform: TransformName = "none";
  let confidence = 0;

  if (has(text, /\b(email|e mail|mail|correo electr[oó]nico|courriel|e post|e postadress)\b/)) {
    key = "contact.emails.value";
    confidence = 0.94;
  } else if (has(text, /\b(calling code|dial(?:ing)? code|vorwahl|prefisso)\b/) ||
    (has(text, /\bcountry code\b/) && (field.type === "tel" || autocompleteFieldName(field) === "tel-country-code"))) {
    key = "contact.phones.countryCode";
    transform = "phone:country-code-digits";
    confidence = 0.9;
  } else if (has(text, /\b(phone|tel|mobile|cell|telefon|telefono|tel[eé]fono|t[eé]l[eé]phone|telefone|telepon|điện thoại)\b/)) {
    if (has(text, /\b(country code|calling code|vorwahl|prefisso)\b/)) {
      key = "contact.phones.countryCode";
      transform = "phone:split-country-code";
    } else {
      key = "contact.phones.number";
      transform = field.type === "number" ? "phone:national-digits" : field.type === "tel" ? "phone:national" : "phone:e164";
    }
    confidence = 0.9;
  } else if (has(text, /\b(website|url|homepage)\b/)) {
    key = "work.website";
    confidence = 0.82;
  } else if (has(text, /\b(company name|business name|organization|organisation|company|employer|firma|azienda|empresa|soci[eé]t[eé]|entreprise|companhia|perusahaan|c[oô]ng ty)\b/) || includesAny(text, "会社名", "회사명", "บริษัท", "الشركة", "tên công ty", "اسم الشركة", "公司名称", "şirket")) {
    key = "work.company";
    confidence = 0.94;
  } else if (has(text, /\b(full name|your name|nombre completo|nombre y apellidos|nom complet|nome completo|nome e sobrenome|nama lengkap)\b/) || includesAny(text, "họ và tên", "ad soyad", "الاسم الكامل", "姓名", "氏名", "ชื่อ นามสกุล")) {
    key = "identity.givenName";
    transform = "name:full";
    confidence = 0.72;
  } else if (has(text, /\b(first name|given name|forename|vorname|pr[eé]nom|nombre de pila|nome pr[oó]prio|nama depan|ad)\b/) || includesAny(text, "tên", "ชื่อ", "名")) {
    key = "identity.givenName";
    confidence = 0.93;
  } else if (has(text, /\b(last name|family name|surname|nachname|cognome|nom de famille|apellido|sobrenome|nama belakang|นามสกุล)\b/) || includesAny(text, "họ", "姓")) {
    key = "identity.familyName";
    confidence = 0.93;
  } else if (has(text, /\b(middle name|additional name)\b/)) {
    key = "identity.middleName";
    confidence = 0.93;
  } else if (has(text, /\b((?:place|city|town) of birth|birthplace|birth city)\b/)) {
    key = "identity.placeOfBirth";
    confidence = 0.9;
  } else if (has(text, /\b((?:date|day|month|year) of birth|birth (?:date|month|year|day)|birthdate|birthday|dob|geboren|geburtsdatum|data di nascita|data de nascimento|fecha de nacimiento|date de naissance)\b/)) {
    key = "identity.dateOfBirth";
    confidence = 0.9;
  } else if (has(text, /\b(gender|sex|geschlecht|genere)\b/)) {
    key = "identity.gender";
    confidence = 0.82;
  } else if (has(text, /\b(nationality|nationalitat|nazionalita)\b/)) {
    key = "identity.nationality";
    transform = field.options ? "select:match-option" : "country:name-in-page-lang";
    confidence = 0.84;
  } else if (has(text, /\b(job title|position|role|beruf|professione)\b/)) {
    key = "work.jobTitle";
    confidence = 0.82;
  } else if (has(text, /\b(passport issuing country|passport country of issue)\b/)) {
    key = "documents.passportIssuingCountry";
    transform = field.options ? "select:match-option" : "country:name-in-page-lang";
    confidence = 0.9;
  } else if (has(text, /\bpassport (?:number|no)\b/)) {
    key = "documents.passportNumber";
    confidence = 0.82;
  } else if (has(text, /\b(tax id|tax number|tin)\b/)) {
    key = "documents.taxId";
    confidence = 0.82;
  } else if (has(text, /\b(street number|house number|building number|hausnummer)\b/)) {
    key = "addresses.streetNumber";
    confidence = 0.93;
  } else if (has(text, /\b(address line 2|apt|apartment|suite|unit)\b/)) {
    key = "addresses.line2";
    confidence = 0.8;
  } else if (has(text, /\b(street|address line 1|adresse|strasse|via)\b/)) {
    key = "addresses.street";
    confidence = 0.88;
  } else if (has(text, /\b(city|town|locality|ort|stadt|citta)\b/)) {
    key = "addresses.city";
    confidence = 0.88;
  } else if (has(text, /\b(state|province|region|bundesland|provincia)\b/)) {
    key = "addresses.region";
    confidence = 0.82;
  } else if (has(text, /\b(zip|zipcode|zip code|postal|postal code|postcode|pin code|plz|cap)\b/) || includesAny(text, "mã bưu chính", "الرمز البريدي", "우편번호", "郵便番号")) {
    key = "addresses.postalCode";
    confidence = 0.88;
  } else if (has(text, /\b(country|land|paese|pa[ií]s|pays|negara)\b/) || includesAny(text, "quốc gia", "国家", "国", "البلد")) {
    key = "addresses.country";
    transform = field.options ? "select:match-option" : "country:name-in-page-lang";
    confidence = 0.86;
  } else if (has(text, /^name[ *:]*$/)) {
    key = "identity.givenName";
    transform = "name:full";
    confidence = 0.72;
  }

  if (!key) return null;

  return {
    fieldId: field.id,
    profileKey: key,
    transform,
    confidence
  };
}

function entryFromCandidate(
  field: FieldDescriptor,
  profile: Profile,
  pageLang: string,
  candidate: MappingCandidate
): FillPlanEntry {
  const transform = field.options && candidate.transform === "none" && candidate.profileKey !== "SKIP"
    ? "select:match-option"
    : candidate.transform;
  const base = {
    fieldId: field.id,
    ...(field.ref ? { ref: field.ref } : {}),
    ...(field.formKey ? { formKey: field.formKey } : {}),
    ...(field.controlKind ? { controlKind: field.controlKind } : {}),
    ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
    profileKey: candidate.profileKey,
    transform,
    confidence: candidate.confidence,
    label: field.label
  };

  const safety = entryStatusForSafety(safetyDecision(field, candidate.profileKey));
  if (safety) {
    return {
      ...base,
      profileKey: "SKIP",
      value: "",
      status: safety.status,
      blockReason: safety.blockReason
    };
  }
  if (candidate.profileKey === "SKIP" || candidate.confidence < 0.5) {
    return { ...base, value: "", status: "low-confidence" };
  }

  const transformed = transformProfileValue(
    profile,
    candidate.profileKey,
    transform,
    field,
    pageLang
  );

  if (!transformed.value.trim()) {
    return { ...base, value: "", status: "low-confidence", warning: transformed.warning };
  }

  const { selectedOptionValue } = transformed;
  const status =
    (field.options || transform === "select:match-option") && !selectedOptionValue
      ? "unresolved-option"
      : "ready";

  return {
    ...base,
    value: transformed.value,
    status,
    ...(selectedOptionValue ? { selectedOptionValue } : {}),
    ...(transformed.warning ? { warning: transformed.warning } : {})
  };
}

export function recomputePlanEntry(
  field: FieldDescriptor,
  profile: Profile,
  pageLang: string,
  correction: { profileKey: string; transform: TransformName }
): FillPlanEntry {
  return entryFromCandidate(field, profile, pageLang, {
    fieldId: field.id,
    profileKey: correction.profileKey,
    transform: correction.transform,
    confidence: correction.profileKey === "SKIP" ? 0 : 1
  });
}

async function promptCandidates(
  fields: FieldDescriptor[],
  keys: string[],
  page: { locale: string; pageTitle: string; pageLang: string },
  screenshot?: Blob
): Promise<{ candidates: MappingCandidate[]; visionUsed: boolean }> {
  const batches: MappingCandidate[] = [];
  let visionUsed = false;

  for (let index = 0; index < fields.length; index += 15) {
    const batch = fields.slice(index, index + 15);
    const promptResult = await mapFieldsWithPromptApi(batch, keys, page, screenshot);
    if (promptResult) {
      batches.push(...promptResult.candidates);
      visionUsed ||= promptResult.visionUsed;
    } else {
      // A stalled or unavailable model should cost at most one wait per form.
      // Unmapped fields fall back to the deterministic mapper below.
      break;
    }
  }

  return { candidates: batches, visionUsed };
}

export async function createFillPlan(options: {
  fields: FieldDescriptor[];
  profile: Profile;
  url: string;
  frameOrigin?: string | undefined;
  topOrigin?: string | undefined;
  pageLang: string;
  pageTitle: string;
  screenshot?: Blob;
}): Promise<FillPlan> {
  const signature = await formSignature(options.url, options.fields, options);
  const keys = automaticKeys(options.profile);
  const profileKeys = [...keys.values()];
  const cached = await getCachedMappings(signature, options.fields, profileKeys);
  const saved = new Map(cached?.map((item) => [item.fieldId, item]));
  const { candidates, visionUsed } = await promptCandidates(
    options.fields.filter((field) => !saved.has(field.id)),
    profileKeys,
    { locale: navigator.language, pageLang: options.pageLang, pageTitle: options.pageTitle },
    options.screenshot
  );
  const suggestions = new Map(candidates.map((item) => [item.fieldId, item]));
  // A site accepting a value does not establish that the guess was correct.
  // Apply the same local checks to earlier automatic matches and model output.
  const resolvedCandidates = options.fields.map((field) => {
    const previous = saved.get(field.id);
    const suggestion = previous?.manual ? undefined : previous ?? suggestions.get(field.id);
    return candidateForField(field, keys, suggestion);
  });
  const refinedCandidates = refineCandidates(options.fields, resolvedCandidates, profileKeys, options.profile);

  // Saved corrections come from a reviewed preview. Do not reinterpret them
  // as guesses about a neighbouring address or phone number.
  const entries = options.fields.map((field, index) => {
    const previous = saved.get(field.id);
    const candidate = previous?.manual ? previous : refinedCandidates[index]!;
    const entry = entryFromCandidate(field, options.profile, options.pageLang, candidate);
    return previous?.manual && entry.status === "ready" ? { ...entry, savedMatch: true } : entry;
  });

  return {
    signature,
    createdAt: Date.now(),
    visionUsed,
    entries,
    forms: [...new Map(options.fields.map((field) => {
      const key = field.formKey ?? "document";
      return [key, {
        key,
        label: field.form?.label ?? key,
        supportsStepReview: field.form?.instance !== undefined,
        fieldCount: options.fields.filter((candidate) => (candidate.formKey ?? "document") === key).length
      }] as const;
    })).values()],
    selectedFormKey: selectDefaultForm(options.fields, entries)
  };
}

function selectDefaultForm(fields: FieldDescriptor[], entries: FillPlanEntry[]): string {
  const readyForms = new Set(entries.filter((entry) => entry.status === "ready")
    .map((entry) => entry.formKey ?? "document"));
  const groups = new Map<string, { count: number; eligible: number; penalty: number }>();
  fields.forEach((field) => {
    const key = field.formKey ?? "document";
    const current = groups.get(key) ?? { count: 0, eligible: 0, penalty: 0 };
    current.count += 1;
    if (safetyDecision(field).action !== "block") current.eligible += 1;
    const text = `${field.form?.label ?? ""} ${field.sectionHeading ?? ""} ${field.nearbyText}`;
    if (/\b(search|login|sign in|newsletter|subscribe|footer|header|navigation|nav)\b/i.test(text)) current.penalty += 8;
    groups.set(key, current);
  });
  return [...groups.entries()].filter(([key]) => readyForms.size === 0 || readyForms.has(key)).sort((a, b) =>
    ((b[1].eligible * 10 + b[1].count) - b[1].penalty) -
    ((a[1].eligible * 10 + a[1].count) - a[1].penalty)
  )[0]?.[0] ?? "document";
}
