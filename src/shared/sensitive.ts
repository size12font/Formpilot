import type { FieldDescriptor, SensitiveSemanticType } from "./types";

const SENSITIVE_PATTERNS: Array<[SensitiveSemanticType, RegExp]> = [
  ["card_number", /\b((?:(?:credit|debit) ?)?card ?(?:number|num|no|name|holder)|(?:credit|debit|cc) ?(?:number|num|no|name)|(?:credit|debit) ?card|name (?:as it appears )?on (?:(?:the|your) )?card)\b/i],
  ["card_number", /\b(n[uú]mero (?:do cart[aã]o|de tarjeta)|nome (?:no|do titular do) cart[aã]o)\b/i],
  ["card_expiry", /\b(expiry|expiration|cc exp|valid thru|valid until|mm\s*\/\s*yy)\b/i],
  ["card_cvc", /\b(cvc2?|cvv2?|csc|security ?code|card code)\b/i],
  ["iban", /\biban\b/i],
  ["account_number", /\b((?:bank ?)?(?:account|acct) ?(?:number|num|no|holder)|bank ?(?:account|name|branch|code))\b/i],
  ["routing_number", /\b(routing ?(?:number|no)|sort code|aba|swift code|bic)\b/i],
  ["password", /\b(pass ?word|pass ?code|pin)\b/i],
  ["otp", /\b(otp(?: ?code)?\d*|one ?time(?: ?(?:code|passcode|password))?|(?:two|2) ?factor|2 ?fa|mfa)\b/i],
  ["otp", /\b(?:verification|confirmation|authentication|authenticator|auth|sms|recovery|backup|login|sign ?in|access) ?(?:code|token)\d*\b/i],
  ["otp", /\b(code (?:we )?(?:sent|texted|emailed)|c[oó]digo de (?:acesso|verifica[cç][aã]o|verificaci[oó]n))\b/i]
];

export type Signals = Pick<
  FieldDescriptor,
  "type" | "name" | "domId" | "autocomplete" | "placeholder" | "label" | "nearbyText"
> & Partial<Pick<FieldDescriptor, "sectionHeading">>;

// Field identifiers often use camelCase, snake_case or hyphens in place of spaces.
export function signalText(field: Signals): string {
  return [field.name, field.domId, field.autocomplete, field.placeholder, field.label, field.nearbyText, field.sectionHeading]
    .filter(Boolean)
    .join(" ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/[\s_-]+/g, " ");
}

export function sensitiveSemanticType(field: Signals): SensitiveSemanticType | null {
  if (field.type?.toLowerCase() === "password") return "password";

  const autocomplete = field.autocomplete?.toLowerCase().split(/\s+/) ?? [];
  const cardToken = autocomplete.find((token) => token.startsWith("cc-"));
  if (cardToken) {
    if (cardToken.includes("csc")) return "card_cvc";
    if (cardToken.includes("exp")) return "card_expiry";
    return "card_number";
  }
  if (autocomplete.includes("one-time-code")) return "otp";
  if (autocomplete.includes("current-password") || autocomplete.includes("new-password")) {
    return "password";
  }

  const text = signalText(field);
  for (const [kind, pattern] of SENSITIVE_PATTERNS) {
    if (pattern.test(text)) return kind;
  }

  return null;
}

export function isSensitiveField(field: Signals): boolean {
  return sensitiveSemanticType(field) !== null;
}
