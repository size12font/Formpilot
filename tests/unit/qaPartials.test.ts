import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractFields } from "@/content/extractor";
import { fillEntries } from "@/content/actuator";
import { createFillPlan } from "@/background/mappingEngine";
import { QA_PROFILE } from "@/shared/qaProfile";

const plan = () => createFillPlan({
  fields: extractFields(), profile: QA_PROFILE,
  url: "https://example.test/contact", pageLang: "en", pageTitle: "Contact"
});

describe("public contact regressions", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 2000, top: 2000, bottom: 2032, left: 0, right: 200,
      width: 200, height: 32, toJSON: () => ({})
    });
  });

  it("fills formless contact fields below the fold while preserving protected fields", async () => {
    document.body.innerHTML = `
      <main><label>Email<input id="email" autocomplete="email"></label>
      <label>Password<input id="password" type="password"></label>
      <div hidden><input id="hidden" autocomplete="email"></div>
      <label>Leave this field blank<input id="trap" autocomplete="email"></label>
      <label>Consent<input id="consent" type="checkbox"></label></main>`;
    const result = await plan();
    expect(result.entries.find((entry) => entry.profileKey === "contact.emails[0].value")?.status).toBe("ready");
    expect(result.forms).toHaveLength(1);
    await fillEntries(result.entries, { simulateTyping: false });
    expect(document.querySelector<HTMLInputElement>("#email")?.value).toBe("avery.example@example.com");
    for (const id of ["password", "hidden", "trap"]) {
      expect(document.querySelector<HTMLInputElement>(`#${id}`)?.value).toBe("");
    }
    expect(document.querySelector<HTMLInputElement>("#consent")?.checked).toBe(false);
  });

  it.each(["Choose…", "Select...", "Please select", "--", "Select a country"])(
    "fills a select with the nonempty placeholder %s", async (placeholder) => {
      document.body.innerHTML = `<label>Country<select id="country" autocomplete="country">
        <option value="sentinel">${placeholder}</option><option value="US">United States</option>
        </select></label>`;
      const result = await plan();
      expect(result.entries[0]).toMatchObject({ status: "ready", selectedOptionValue: "US" });
      await fillEntries(result.entries, { simulateTyping: false });
      expect(document.querySelector<HTMLSelectElement>("select")?.value).toBe("US");
    }
  );

  it("preserves genuine selections and leaves unmatched choices unresolved", async () => {
    document.body.innerHTML = `<label>Country<select autocomplete="country">
      <option value="CA">Canada</option><option value="US">United States</option></select></label>`;
    expect((await plan()).entries[0]?.status).toBe("skipped-prefilled");
    document.querySelector("select")!.innerHTML = `<option value="0">Choose…</option>
      <option value="CA">Canada</option><option disabled value="US">United States</option>`;
    expect((await plan()).entries[0]?.status).toBe("unresolved-option");
  });

  it("selects a form with ready entries instead of a larger unmappable form", async () => {
    document.body.innerHTML = `<form id="unknown"><input aria-label="Question A">
      <input aria-label="Question B"><input aria-label="Question C"></form>
      <form id="contact"><input aria-label="Email" autocomplete="email"></form>`;
    expect((await plan()).selectedFormKey).toBe("form:contact");
  });
});
