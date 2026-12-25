import { describe, expect, it } from "vitest";
import { recomputePlanEntry } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";
import { protectedTextReason, safetyDecision } from "@/shared/safety";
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
    { autocomplete: "section-checkout transaction-amount" },
    { autocomplete: "transaction-currency" },
    { name: "creditCardNumber" },
    { name: "creditcardnumber" },
    { name: "bank_account_number" },
    { name: "bankaccountnumber" },
    { domId: "checkout-cvv_code" },
    { name: "accountRoutingNumber" },
    { name: "user_password" },
    { name: "oneTimeCode" },
    { name: "onetimecode" },
    { name: "otpCode" },
    { name: "otpcode" },
    { name: "twoFactorCode" },
    { name: "emailRecoveryCode" },
    { name: "g-recaptcha-response" },
    { name: "hCaptcha" },
    { name: "verification_code" },
    { label: "Name on card" },
    { label: "Cardholder name" },
    { label: "PIN" },
    { label: "Email 2FA code" },
    { name: "otp1" },
    { name: "emailOTP6" },
    { label: "Email confirmation code" },
    { name: "verificationCode1" },
    { name: "emailVerificationToken" },
    { label: "Enter the code sent to your email" },
    { label: "Code we sent to your mobile" },
    { label: "Email sign-in code" },
    { label: "Authenticator code" },
    { label: "Código de acesso" },
    { label: "Nome no cartão" },
    { label: "Bank name" },
    { label: "Bank branch code" },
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
    [{ label: "Keep this field empty" }, "honeypot"],
    [{ label: "Leave this email field blank" }, "honeypot"],
    [{ label: "Não preencha este campo" }, "honeypot"],
    [{ label: "I agree to receive emails" }, "consent"],
    [{ name: "emailOptIn" }, "consent"],
    [{ label: "I accept" }, "consent"],
    [{ label: "Subscribe to email updates" }, "marketing"],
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

  it("keeps ordinary contact, confirmation and country code fields eligible", () => {
    for (const label of ["Confirm email", "Country calling code", "Email for verification", "Postal code"]) {
      expect(safetyDecision({ ...contact, label })).toEqual({ action: "allow" });
    }
  });

  it("keeps instructions private while preserving the reason a field is protected", () => {
    for (const text of ["Leave this blank", "Password", "Accept terms", "Receive newsletter"]) {
      const reason = protectedTextReason(text);
      expect(reason).toBeDefined();
      expect(safetyDecision({ ...contact, safetySignals: ["visible", reason!] }))
        .toEqual({ action: "block", reason });
    }
    expect(protectedTextReason("Name as shown on your passport")).toBeUndefined();
    expect(safetyDecision({ ...contact, safetySignals: ["unexpected"] }))
      .toEqual({ action: "block", reason: "hidden" });
  });

  it("blocks consent hidden in a later choice even after a manual match", () => {
    for (const option of [
      { text: "I accept the terms", value: "yes" },
      { text: "Yes", value: "privacyConsent" }
    ]) {
      const result = recomputePlanEntry({
        ...contact, type: "radio", controlKind: "radio-group", label: "No",
        options: [{ text: "No", value: "no" }, option]
      }, QA_PROFILE, "en", { profileKey: "custom.department", transform: "none" });
      expect(result).toMatchObject({ status: "blocked", blockReason: "consent", value: "" });
    }
  });
});
