import { describe, expect, it } from "vitest";
import { recomputePlanEntry } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";
import { safetyDecision } from "@/shared/safety";
import type { FieldDescriptor } from "@/shared/types";

const contact: FieldDescriptor = {
  id: "contact", frameId: 0, tag: "input",
  label: "Name", nearbyText: "", sectionHeading: null,
  bbox: { x: 0, y: 0, w: 100, h: 20 }
};

describe("protected field signals", () => {
  it.each([
    { autocomplete: "section-checkout billing CC-NAME" },
    { autocomplete: "section-checkout cc-exp-month" },
    { name: "creditCardNumber" },
    { name: "bank_account_number" },
    { domId: "checkout-cvv_code" },
    { name: "accountRoutingNumber" },
    { name: "user_password" },
    { name: "oneTimeCode" },
    { name: "otpCode" },
    { name: "verification_code" },
    { label: "Name on card" },
    { label: "Cardholder name" },
    { label: "PIN" },
    { label: "Email 2FA code" },
    { name: "otp1" },
    { name: "emailOTP6" },
    { label: "Email confirmation code" },
    { label: "Código de verificação" },
    { label: "Número do cartão" },
    { name: "ccNum" },
    { name: "cardName" },
    { label: "Name as it appears on your card" },
    { sectionHeading: "Credit card details" },
    { sectionHeading: "Bank account" }
  ])("keeps a manual correction from enabling %o", (signals) => {
    const corrected = recomputePlanEntry({ ...contact, ...signals }, QA_PROFILE, "en", {
      profileKey: "identity.givenName", transform: "none"
    });
    expect(corrected).toMatchObject({ status: "skipped-sensitive", value: "", profileKey: "SKIP" });
  });

  it.each([
    [{ name: "_gotcha" }, "honeypot"],
    [{ name: "contact_honeypot" }, "honeypot"],
    [{ name: "emailDoNotFill" }, "honeypot"],
    [{ label: "Leave this blank" }, "honeypot"],
    [{ name: "email", label: "Leave this field empty" }, "honeypot"],
    [{ label: "Don’t fill this in" }, "honeypot"],
    [{ name: "aceitoOsTermos" }, "consent"],
    [{ label: "入力しない" }, "honeypot"],
    [{ name: "privacyConsent" }, "consent"],
    [{ label: "同意します" }, "consent"],
    [{ name: "contact_newsletter" }, "marketing"],
    [{ type: "hidden" }, "hidden"]
  ] as const)("blocks %o as %s", (signals, reason) => {
    expect(safetyDecision({ ...contact, ...signals })).toEqual({ action: "block", reason });
  });

  it("does not treat billing addresses as card numbers", () => {
    expect(safetyDecision({ ...contact, autocomplete: "section-order billing given-name" }))
      .toEqual({ action: "allow" });
  });
});
