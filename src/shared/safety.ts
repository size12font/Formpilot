import { isSensitiveField, signalText, type Signals } from "./sensitive";
import type {
  FieldDescriptor,
  SafetyBlockReason,
  SafetyDecision
} from "./types";

const HONEYPOT = /\b((?:leave|keep) (?:(?:this |the )?(?:email |website )?field |this )?(?:blank|empty)|do not fill|don['’]?t fill|honey ?pot|bot ?trap|spam ?trap|gotcha|dejar en blanco|deixe em branco|n[aã]o preencha)\b|入力しない|입력하지 마세요|لا تملأ/i;
const CONSENT = /\b(consent|i (?:agree|accept)|opt ?(?:in|out)|terms(?: and conditions)?|privacy(?: policy)?|acepto|autorizo|pol[ií]tica de privacidad|datenschutz|bedingungen|consenso|termos|privacidade)\b|同意|プライバシー|개인정보|ยินยอม|ความเป็นส่วนตัว/i;
const MARKETING = /\b(marketing|newsletter|(?:un)?subscribe|promotional|promotions|receive (?:relevant )?content|commercial messages|publicidad|mercadotecnia|bolet[ií]n|werbung|promozion|pemasaran|quảng cáo)\b|การตลาด/i;
const CHALLENGE_OR_PAYMENT = /\b((?:re ?|h ?)?captcha|transaction (?:amount|currency))\b/i;

function protectedReason(field: Signals): SafetyBlockReason | undefined {
  if (isSensitiveField(field)) return "sensitive";
  const text = signalText(field);
  if (CHALLENGE_OR_PAYMENT.test(text)) return "sensitive";
  if (HONEYPOT.test(text)) return "honeypot";
  if (MARKETING.test(text)) return "marketing";
  if (CONSENT.test(text)) return "consent";
}

// The content script can check instructions and late menu options locally
// without attaching their text to a field descriptor.
export function protectedTextReason(text: string): SafetyBlockReason | undefined {
  return text ? protectedReason({ label: text, nearbyText: "" }) : undefined;
}

function blocked(reason: SafetyBlockReason): SafetyDecision {
  return { action: "block", reason };
}

export function safetyDecision(
  field: FieldDescriptor,
  profileKey?: string
): SafetyDecision {
  if (field.currentValue?.trim()) return blocked("prefilled");
  const reason = protectedReason(field);
  if (reason) return blocked(reason);
  if (field.type?.toLowerCase() === "file") return blocked("file");
  const signal = field.safetySignals?.find((item) => item !== "visible");
  if (signal !== undefined) {
    if (signal === "sensitive" || signal === "consent" || signal === "marketing" || signal === "honeypot") {
      return blocked(signal);
    }
    return blocked("hidden");
  }

  if (field.type?.toLowerCase() === "hidden") return blocked("hidden");
  // A group's first label may simply say “No”. Check the rest of the
  // options before proposing or allowing a saved correction.
  if (field.options?.length) {
    const optionReason = protectedTextReason(field.options.map(({ text, value }) => `${text} | ${value}`).join(" | "));
    if (optionReason) return blocked(optionReason);
  }

  const kind = field.controlKind;
  const type = field.type?.toLowerCase();
  if (kind === "checkbox" || type === "checkbox") return blocked("manual-choice");
  if (kind === "unsupported") return blocked("unsupported-control");
  if ((kind === "radio-group" || type === "radio") && !profileKey) {
    return { action: "review", reason: "manual-choice" };
  }
  if (
    (kind === "radio-group" || type === "radio") &&
    profileKey !== "identity.gender" &&
    !profileKey?.startsWith("custom.")
  ) {
    return blocked("manual-choice");
  }

  return { action: "allow" };
}

export function entryStatusForSafety(decision: SafetyDecision): {
  status: "skipped-sensitive" | "skipped-prefilled" | "blocked";
  blockReason: SafetyBlockReason;
} | null {
  if (decision.action !== "block") return null;
  if (decision.reason === "sensitive") {
    return { status: "skipped-sensitive", blockReason: decision.reason };
  }
  if (decision.reason === "prefilled") {
    return { status: "skipped-prefilled", blockReason: decision.reason };
  }
  return { status: "blocked", blockReason: decision.reason };
}
