import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillEntries, fillEntry } from "@/content/actuator";
import { extractFields } from "@/content/extractor";
import { verifyEntries } from "@/content/verifier";
import type { FillPlanEntry } from "@/shared/types";

describe("actuator and verifier", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 160, 30));
  });
  afterEach(() => vi.restoreAllMocks());

  it("flags a page that joins separate address lines after filling", async () => {
    document.body.innerHTML = '<textarea aria-label="Street address"></textarea>';
    const entry: FillPlanEntry = {
      fieldId: extractFields()[0]!.id, controlKind: "textarea",
      profileKey: "addresses[0].street", transform: "none", value: "1 Road\nUnit 4",
      confidence: 1, status: "ready"
    };
    await fillEntry(entry, { simulateTyping: true });
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
    document.querySelector("textarea")!.value = "1 Road Unit 4";
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
  });

  it("reports cleared when site JS removes value on blur", async () => {
    document.body.innerHTML = `<input id="email" />`;
    const input = document.getElementById("email") as HTMLInputElement;
    let beforeClear: string | undefined;
    input.addEventListener("blur", () => {
      beforeClear = input.value;
      input.value = "";
    });

    const entry: FillPlanEntry = {
      fieldId: extractFields()[0]!.id,
      profileKey: "contact.emails[0].value",
      transform: "none",
      value: "avery@example.com",
      confidence: 1,
      status: "ready"
    };

    const attempts = await fillEntries([entry], { simulateTyping: false });
    expect(attempts[0]?.status).toBe("filled");
    expect(beforeClear).toBe(entry.value);
    expect(verifyEntries([entry])[0]?.status).toBe("cleared");
  });

  it.each([
    ["date", "2001-05-23"],
    ["month", "2025-11"],
    ["number", "-3.5"]
  ])("writes a complete native %s even when typing is enabled", async (type, value) => {
    document.body.innerHTML = `<input aria-label="Value" type="${type}" step="any">`;
    const input = document.querySelector("input")!;
    const seen: string[] = [];
    input.oninput = () => seen.push(input.value);
    const entry: FillPlanEntry = {
      fieldId: extractFields()[0]!.id,
      profileKey: "custom.value",
      transform: "none", value, confidence: 1, status: "ready"
    };
    expect((await fillEntry(entry, { simulateTyping: true })).status).toBe("filled");
    expect(seen).toEqual([value]);
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
  });

  it("never verifies a cleared phone field when the edit contains no digits", () => {
    document.body.innerHTML = '<input type="tel" aria-label="Phone">';
    const entry: FillPlanEntry = {
      fieldId: extractFields()[0]!.id,
      profileKey: "contact.phones[0].number",
      transform: "phone:national", value: "unknown", confidence: 1, status: "ready"
    };
    expect(verifyEntries([entry])[0]?.status).toBe("cleared");
  });

  it("preserves a user’s incomplete number even when the browser exposes an empty value", async () => {
    document.body.innerHTML = '<input type="number" aria-label="Unit">';
    const input = document.querySelector("input")!;
    const entry: FillPlanEntry = {
      fieldId: extractFields()[0]!.id,
      profileKey: "custom.unit",
      transform: "none", value: "12", confidence: 1, status: "ready"
    };
    vi.spyOn(input.validity, "badInput", "get").mockReturnValue(true);
    expect((await fillEntry(entry, { simulateTyping: false })).status).toBe("blocked");
    expect(input.value).toBe("");
    expect(extractFields()[0]?.currentValue).toBe("prefilled");
  });
});
