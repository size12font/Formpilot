import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillEntry } from "@/content/actuator";
import { extractFields } from "@/content/extractor";
import { verifyEntries } from "@/content/verifier";
import { safetyDecision } from "@/shared/safety";
import type { FieldDescriptor, FillPlanEntry } from "@/shared/types";

function preview(field: FieldDescriptor): FillPlanEntry {
  return {
    fieldId: field.id,
    ref: field.ref,
    controlKind: field.controlKind,
    profileKey: "identity.givenName",
    transform: "none",
    value: "Avery",
    confidence: 1,
    status: "ready"
  };
}

const direct = { simulateTyping: false };

beforeEach(() => {
  document.body.innerHTML = "";
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 160, 30));
});

afterEach(() => vi.restoreAllMocks());

describe("the identity of a previewed field", () => {
  it("keeps forms separate when controls named id mask the form's property", () => {
    document.body.innerHTML = `
      <form id="first"><input type="hidden" name="id"><input type="email"></form>
      <form id="second"><input type="hidden" name="id"><input type="email"></form>`;
    // jsdom does not implement named property access on HTMLFormElement.
    document.querySelectorAll("form").forEach((form) =>
      Object.defineProperty(form, "id", { value: form.elements.namedItem("id") })
    );
    expect(extractFields().map((field) => field.formKey)).toEqual(["form:first", "form:second"]);
  });

  it("honours an explicit combobox button owner and stops if that owner changes", async () => {
    document.body.innerHTML = `
      <form id="first"></form>
      <form id="second">
        <button type="button" role="combobox" form="first" aria-label="Given name">Select</button>
      </form>`;
    const field = extractFields()[0]!;
    expect(field.formKey).toBe("form:first");
    const button = document.querySelector("button")!;
    const clicked = vi.fn();
    button.onclick = clicked;
    button.removeAttribute("form");
    expect((await fillEntry(preview(field), direct)).status).toBe("blocked");
    expect(clicked).not.toHaveBeenCalled();
  });

  it("keeps separate forms with the same name and radio names independent", () => {
    document.body.innerHTML = `
      <form name="guest"><input type="radio" name="gender" value="A"></form>
      <form name="guest"><input type="radio" name="gender" value="B"></form>`;
    const fields = extractFields();
    expect(new Set(fields.map((field) => field.formKey)).size).toBe(2);
    expect(fields.map((field) => field.options?.[0]?.value)).toEqual(["A", "B"]);
  });

  it("never transfers a preview to a different form occupying the same position", async () => {
    document.body.innerHTML = '<form><input name="first" aria-label="First name"></form>';
    const entry = preview(extractFields()[0]!);
    const form = document.querySelector("form")!;
    form.replaceWith(form.cloneNode(true));
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("input")!.value).toBe("");
  });

  it("invalidates an older preview when a wizard reuses the same input on rescan", async () => {
    document.body.innerHTML = '<input aria-label="First name">';
    const entry = preview(extractFields()[0]!);
    const input = document.querySelector("input")!;
    input.setAttribute("aria-label", "Last name");
    const [next] = extractFields();
    expect(next?.label).toBe("Last name");
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(input.value).toBe("");
    expect(verifyEntries([entry])[0]?.status).toBe("detached");
  });

  it("does not mistake an inactive step for a newly rendered replacement", async () => {
    document.body.innerHTML = `
      <section><input name="first" aria-label="First name"></section>
      <section hidden><input name="first" aria-label="First name"></section>`;
    const entry = preview(extractFields()[0]!);
    document.querySelector("section")!.remove();
    document.querySelector("section")!.hidden = false;
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("input")!.value).toBe("");
  });

  it("protects a field even when a native label masks a new sensitive accessible name", async () => {
    document.body.innerHTML = '<label>First name<input></label>';
    const entry = preview(extractFields()[0]!);
    const input = document.querySelector("input")!;
    input.onfocus = () => input.setAttribute("aria-label", "Card number");
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(input.value).toBe("");
  });

  it("rechecks nearby text when an unlabelled wizard field is repurposed", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<span>First name</span><input name="answer">';
    const field = extractFields()[0]!;
    expect(field.label).toBe("First name");
    const input = root.querySelector("input")!;
    input.onfocus = () => { root.querySelector("span")!.textContent = "Card number"; };
    expect((await fillEntry(preview(field), direct)).status).toBe("blocked");
    expect(input.value).toBe("");
  });

  it("marks only labels inferred from proximity", () => {
    document.body.innerHTML = `
      <span>Passport number</span>
      <input><input title="First name"><input placeholder="City">
      <label>Street<input></label><input aria-label="Country">`;
    const fields = extractFields();
    expect(fields.map(({ label, inferredLabel }) => [label, inferredLabel])).toEqual([
      ["Passport number", true], ["First name", undefined], ["City", undefined],
      ["Street", undefined], ["Country", undefined]
    ]);
  });

  it("rejects a nearby copy of a label that lost its explicit association", async () => {
    document.body.innerHTML = '<label for="answer">Passport number</label><input id="answer">';
    const entry = preview(extractFields()[0]!);
    document.querySelector("label")!.removeAttribute("for");
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("input")!.value).toBe("");
  });

  it("checks every associated label before writing", async () => {
    document.body.innerHTML = '<label for="first">Name</label><input id="first">';
    const entry = preview(extractFields()[0]!);
    document.body.insertAdjacentHTML("beforeend", '<label for="first">Name on card</label>');
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("input")!.value).toBe("");
  });

  it("uses an optgroup consent warning without exporting its text", () => {
    document.body.innerHTML = `
      <select aria-label="Preference"><option value="">Choose</option>
        <optgroup label="Marketing consent for synthetic-service">
          <option value="1">Yes</option><option value="2">No</option>
        </optgroup>
      </select>`;
    const field = extractFields()[0]!;
    expect(safetyDecision(field)).toEqual({ action: "block", reason: "marketing" });
    expect(JSON.stringify(field)).not.toContain("synthetic-service");
  });

  it("checks instructions in the field's own shadow root without exporting them", () => {
    document.body.innerHTML = '<span id="hint">Required</span><my-form></my-form>';
    const root = document.querySelector("my-form")!.attachShadow({ mode: "open" });
    root.innerHTML = `
      <input aria-label="Name" aria-describedby="hint warning">
      <span hidden id="hint">Use your full name</span>
      <span hidden id="warning">Leave this field blank. synthetic-private</span>`;
    const field = extractFields()[0]!;
    expect(safetyDecision(field)).toEqual({ action: "block", reason: "honeypot" });
    expect(JSON.stringify(field)).not.toContain("synthetic-private");
  });

  it.each(["aria-description", "title", "aria-describedby"])(
    "stops when %s adds protected instructions on focus", async (attribute) => {
      document.body.innerHTML = '<input aria-label="First name">';
      const entry = preview(extractFields()[0]!);
      const input = document.querySelector("input")!;
      input.onfocus = () => {
        const hint = document.createElement("span");
        hint.id = "hint";
        hint.textContent = "Name on card";
        input.after(hint);
        input.setAttribute(attribute, attribute === "aria-describedby" ? hint.id : hint.textContent);
      };
      expect((await fillEntry(entry, direct)).status).toBe("blocked");
      expect(input.value).toBe("");
    }
  );

  it("rechecks changing instructions before emitting a simulated character", async () => {
    document.body.innerHTML = '<input aria-label="Name" aria-describedby="hint"><p id="hint">Required</p>';
    const entry = preview(extractFields()[0]!);
    const input = document.querySelector("input")!;
    input.addEventListener("beforeinput", () => {
      document.getElementById("hint")!.textContent = "Do not fill";
    });
    expect((await fillEntry(entry, { simulateTyping: true })).status).toBe("blocked");
    expect(input.value).toBe("");
  });

  it("excludes text referenced inside an editable field from metadata", () => {
    document.body.innerHTML = `
      <div contenteditable="true"><span id="description">synthetic-editor</span></div>
      <input aria-labelledby="description">
      <div role="listbox" aria-label="Choice">
        <div role="option">Other <span contenteditable="true">synthetic-other</span></div>
      </div>`;
    expect(JSON.stringify(extractFields())).not.toContain("synthetic-");
  });

  it("keeps editable contents out of form headings and radio option labels", () => {
    document.body.innerHTML = `
      <form><h2>Contact <textarea>synthetic-heading</textarea></h2>
        <label>Choice <input type="radio" name="gender" value="A">
          <span contenteditable="true">synthetic-notes</span>
        </label>
      </form>`;
    const fields = extractFields();
    expect(fields.find((field) => field.type === "radio")?.form?.label).toBe("Contact");
    expect(JSON.stringify(fields)).not.toContain("synthetic-");
  });

  it("does not accept a relabelled option just because its value is unchanged", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <option value="1">Canada</option>
      </select>`;
    const entry = { ...preview(extractFields()[0]!), value: "Canada", selectedOptionValue: "1" };
    const select = document.querySelector("select")!;
    select.options[1]!.text = "Germany";
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(select.value).toBe("");
  });
});
