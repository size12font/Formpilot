import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFillPlan } from "@/background/mappingEngine";
import { fillEntries } from "@/content/actuator";
import { extractFields } from "@/content/extractor";
import { verifyEntries } from "@/content/verifier";
import { QA_PROFILE } from "@/shared/qaProfile";

describe("closed shadow-root forms", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue(
      [{} as DOMRect] as unknown as DOMRectList
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      width: 200,
      height: 32,
      top: 0,
      right: 200,
      bottom: 32,
      left: 0,
      toJSON: () => ({})
    });
  });

  it("extracts, fills, and verifies fields nested in closed roots", async () => {
    const outerHost = document.createElement("checkout-dialog");
    const outerRoot = outerHost.attachShadow({ mode: "closed" });
    const innerHost = document.createElement("address-editor");
    const innerRoot = innerHost.attachShadow({ mode: "closed" });
    innerRoot.innerHTML = `
      <form>
        <label for="first">First name</label>
        <input id="first" autocomplete="given-name">
        <label for="email">Email</label>
        <input id="email" type="email" autocomplete="email">
      </form>
    `;
    outerRoot.append(innerHost);
    document.body.append(outerHost);

    const roots = new WeakMap<Element, ShadowRoot>([
      [outerHost, outerRoot],
      [innerHost, innerRoot]
    ]);
    vi.mocked(chrome.dom.openOrClosedShadowRoot).mockImplementation(
      (element) => roots.get(element) ?? element.shadowRoot
    );

    const fields = extractFields();
    expect(fields.map((field) => field.label)).toEqual(["First name", "Email"]);
    expect(new Set(fields.map((field) => field.formKey)).size).toBe(1);
    expect(fields[0]?.formKey).toMatch(/^shadow-\d+:form:0$/);

    const plan = await createFillPlan({
      fields,
      profile: QA_PROFILE,
      url: "https://example.test/checkout",
      pageLang: "en",
      pageTitle: "Checkout"
    });
    expect(plan.entries.every((entry) => entry.status === "ready")).toBe(true);

    await fillEntries(plan.entries, { simulateTyping: false });

    expect(innerRoot.querySelector<HTMLInputElement>("#first")?.value).toBe("Avery");
    expect(innerRoot.querySelector<HTMLInputElement>("#email")?.value).toBe(
      "avery.example@example.com"
    );
    expect(verifyEntries(plan.entries).every((result) => result.status === "ok")).toBe(true);
  });
});
