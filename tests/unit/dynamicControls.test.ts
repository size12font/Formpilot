import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillEntry } from "@/content/actuator";
import { clearExtractedFields, extractFields } from "@/content/extractor";
import { verifyEntries } from "@/content/verifier";
import type { FieldDescriptor, FillPlanEntry } from "@/shared/types";

const direct = { simulateTyping: false };

function ready(field: FieldDescriptor, value = "Avery"): FillPlanEntry {
  return {
    fieldId: field.id,
    controlKind: field.controlKind,
    profileKey: "identity.givenName",
    transform: "none",
    value,
    confidence: 1,
    status: "ready"
  };
}

beforeEach(() => {
  document.body.innerHTML = "";
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 160, 30)
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("changes between preview and fill", () => {
  it.each([
    ["type", "password"],
    ["autocomplete", "one-time-code"],
    ["aria-label", "Card number"],
    ["readonly", ""],
    ["maxlength", "2"],
    ["disabled", ""],
    ["aria-readonly", "true"]
  ])("leaves a field alone after its %s changes", async (attribute, value) => {
    document.body.innerHTML = '<input aria-label="First name">';
    const entry = ready(extractFields()[0]!);
    const input = document.querySelector("input")!;
    input.setAttribute(attribute, value);
    const attempt = await fillEntry(entry, direct);
    expect(input.value).toBe("");
    expect(attempt.status).toBe("blocked");
  });

  it("preserves edits made after preview or on focus", async () => {
    document.body.innerHTML = '<input aria-label="First name"><input aria-label="Last name">';
    const fields = extractFields();
    const [first, last] = document.querySelectorAll("input");
    first!.value = "User entry";
    last!.onfocus = () => { last!.value = "Autofilled"; };
    await fillEntry(ready(fields[0]!), direct);
    await fillEntry(ready(fields[1]!), direct);
    expect([first!.value, last!.value]).toEqual(["User entry", "Autofilled"]);
  });

  it.each([
    '<input aria-label="First name">',
    '<div contenteditable="true" tabindex="0" aria-label="First name"></div>'
  ])("checks a frame that hides on focus before writing to %s", async (markup) => {
    document.body.innerHTML = markup;
    const element = document.body.firstElementChild as HTMLElement;
    const entry = ready(extractFields()[0]!);
    let visible = true;
    element.onfocus = () => { visible = false; };
    const attempt = await fillEntry(entry, { ...direct, frameVisible: async () => visible });
    expect(visible).toBe(false);
    expect(attempt.status).toBe("blocked");
    expect(element instanceof HTMLInputElement ? element.value : element.textContent).toBe("");
  });

  it("stops typing before sending another key to a newly hidden frame", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<input aria-label="First name">';
    const entry = ready(extractFields()[0]!);
    const input = document.querySelector("input")!;
    const keys: string[] = [];
    input.onkeydown = (event) => { keys.push(event.key); };
    const pending = fillEntry(entry, { simulateTyping: true, frameVisible: async () => !input.value });
    await vi.runAllTimersAsync();
    expect((await pending).status).toBe("blocked");
    expect(keys).toEqual(["A"]);
    expect(input.value).toBe("A");
  });

  it("stops a pending write as soon as a preview is retired", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<input aria-label="First name">';
    const input = document.querySelector("input")!;
    const pending = fillEntry(ready(extractFields()[0]!), { simulateTyping: true });
    expect(input.value).toBe("A");
    clearExtractedFields();
    await vi.runAllTimersAsync();
    expect((await pending).status).toBe("blocked");
    expect(input.value).toBe("A");
  });

  it("stops simulated typing when the field changes during beforeinput", async () => {
    document.body.innerHTML = '<input aria-label="First name">';
    const entry = ready(extractFields()[0]!);
    const input = document.querySelector("input")!;
    input.addEventListener("beforeinput", () => { input.type = "password"; });
    const attempt = await fillEntry(entry, { simulateTyping: true });
    expect(input.value).toBe("");
    expect(attempt.status).toBe("blocked");
  });

  it("re-resolves an unambiguous text input even when type is implicit", async () => {
    document.body.innerHTML = '<input id="first" aria-label="First name">';
    const entry = ready(extractFields()[0]!);
    const old = document.querySelector("input")!;
    old.replaceWith(old.cloneNode(true));
    await fillEntry(entry, direct);
    expect(document.querySelector("input")!.value).toBe("Avery");
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
  });

  it("never retargets a detached field to another occurrence", async () => {
    document.body.innerHTML = '<input type="text" name="person"><input type="text" name="person">';
    const entry = ready(extractFields()[1]!);
    document.querySelectorAll("input")[1]!.remove();
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("input")!.value).toBe("");
    expect(verifyEntries([entry])[0]?.status).toBe("detached");
  });

  it("ignores disabled groups and hidden ancestors across shadow boundaries", async () => {
    document.body.innerHTML = `
      <fieldset disabled><input autocomplete="email"></fieldset>
      <div style="opacity:0"><input autocomplete="email"></div>
      <section><my-form></my-form></section>`;
    const root = document.querySelector("my-form")!.attachShadow({ mode: "open" });
    root.innerHTML = '<input aria-label="First name">';
    const fields = extractFields();
    expect(fields.map((field) => field.label)).toEqual(["First name"]);
    document.querySelector("section")!.setAttribute("inert", "");
    expect((await fillEntry(ready(fields[0]!), direct)).status).toBe("blocked");
    expect(root.querySelector("input")!.value).toBe("");
    expect(extractFields()).toHaveLength(0);
  });

  it.each(["overflow-x: hidden", "overflow-y: clip", "content-visibility: hidden"])(
    "stops when a shadow host conceals the field on focus with %s", async (style) => {
      const host = document.body.appendChild(document.createElement("div"));
      vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1, 1));
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = '<input aria-label="First name">';
      const field = extractFields()[0]!;
      const input = root.querySelector("input")!;
      input.onfocus = () => { host.style.cssText = style; };
      expect((await fillEntry(ready(field), direct)).status).toBe("blocked");
      expect(input.value).toBe("");
    }
  );

  it("leaves tiny traps alone and keeps a reachable field inside a scrollable pane", () => {
    document.body.innerHTML = `
      <input id="tiny" aria-label="First name">
      <section style="overflow-y:auto"><input id="reachable" aria-label="First name"></section>`;
    vi.spyOn(document.querySelector("#tiny")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1, 1));
    vi.spyOn(document.querySelector("#reachable")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 800, 160, 30));
    expect(extractFields().map((field) => field.domId)).toEqual(["reachable"]);
  });

  it("keeps prefilled values and closed preview controls out of extraction metadata", () => {
    document.body.innerHTML = `
      <input type="password" value="synthetic-password">
      <label>Message <textarea>synthetic-message</textarea></label>
      <div contenteditable="true">synthetic-notes</div>
      <aside data-formpilot-overlay="true"></aside>`;
    const overlay = document.querySelector("aside")!;
    const root = overlay.attachShadow({ mode: "closed" });
    root.innerHTML = '<input aria-label="Preview input" value="synthetic-profile">';
    vi.mocked(chrome.dom.openOrClosedShadowRoot).mockImplementation((host) =>
      host === overlay ? root : host.shadowRoot
    );
    const fields = extractFields();
    expect(fields).toHaveLength(3);
    expect(fields.every((field) => field.currentValue)).toBe(true);
    expect(JSON.stringify(fields)).not.toContain("synthetic-");
  });

  it("treats aria-describedby as a hint until the field is actually invalid", async () => {
    document.body.innerHTML = '<input aria-label="Name" aria-describedby="hint"><span id="hint">Use your full name</span>';
    const entry = ready(extractFields()[0]!);
    await fillEntry(entry, direct);
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
    document.querySelector("input")!.setAttribute("aria-invalid", "true");
    expect(verifyEntries([entry])[0]).toMatchObject({ status: "invalid", message: "Use your full name" });
  });
});

describe("option safety", () => {
  it("checks the entire question again when another option changes after review", async () => {
    document.body.innerHTML = `
      <select aria-label="Preference"><option value="">Choose</option>
        <option value="1">Yes</option><option value="2">No</option>
      </select>`;
    const entry = { ...ready(extractFields()[0]!, "Yes"), profileKey: "custom.preference", selectedOptionValue: "1" };
    const select = document.querySelector("select")!;
    select.options[2]!.label = "No, I decline marketing emails";
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(select.value).toBe("");
  });

  it.each(["sibling", "menu"])("keeps consent manual when a delayed %s reveals the question", async (source) => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <input role="combobox" aria-controls="choices" aria-label="Preference">
      <div role="listbox" id="choices"></div>`;
    const entry = { ...ready(extractFields()[0]!, "Yes"), profileKey: "custom.preference" };
    const menu = document.getElementById("choices")!;
    const click = vi.fn();
    menu.addEventListener("click", click);
    document.querySelector("input")!.onclick = () => {
      menu.innerHTML = '<span role="option">Yes</span><span role="option">No</span>';
      const question = source === "menu" ? menu : menu.lastElementChild!;
      question.setAttribute("aria-label", "Marketing consent");
    };
    const attempt = fillEntry(entry, direct);
    await vi.runAllTimersAsync();
    expect((await attempt).status).toBe("blocked");
    expect(click).not.toHaveBeenCalled();
  });

  it.each(["option", "optgroup"])("respects aria-disabled on a native %s", async (tag) => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <optgroup label="Countries"><option value="CA">Canada</option></optgroup>
      </select>`;
    const entry = { ...ready(extractFields()[0]!, "Canada"), selectedOptionValue: "CA" };
    const group = document.querySelector("optgroup")!;
    (tag === "option" ? group.firstElementChild! : group).setAttribute("aria-disabled", "true");
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("select")!.value).toBe("");
  });

  it("preserves a real answer even when the native option has an empty value", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="CA">Canada</option>
        <option value="" selected>Prefer not to say</option>
      </select>`;
    const field = extractFields()[0]!;
    const entry = { ...ready(field, "Canada"), selectedOptionValue: "CA" };
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("select")!.selectedIndex).toBe(1);
  });

  it("does not verify a reused option ID after the displayed country changes", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <option value="42">Canada</option>
      </select>`;
    const entry = { ...ready(extractFields()[0]!, "Canada"), selectedOptionValue: "42" };
    const select = document.querySelector("select")!;
    select.onchange = () => { select.options[select.selectedIndex]!.label = "Germany"; };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
  });

  it("detects a changed ARIA choice even if its data value remains the same", async () => {
    document.body.innerHTML = `
      <div role="listbox" aria-label="Country">
        <div role="option" data-value="42">Canada</div>
      </div>`;
    const entry = { ...ready(extractFields()[0]!, "Canada"), selectedOptionValue: "42" };
    const option = document.querySelector<HTMLElement>("[role=option]")!;
    option.onclick = () => {
      option.setAttribute("aria-selected", "true");
      option.textContent = "Germany";
    };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
  });

  it.each([
    ['data-value="Canada"', "Germany"],
    ['data-value="DE"', "Canada"],
    ['aria-label="I accept the terms"', "Canada"]
  ])("never clicks a conflicting late menu row with %s", async (attributes, text) => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <input role="combobox" aria-controls="choices" aria-label="Country">
      <div role="listbox" id="choices"></div>`;
    const menu = document.getElementById("choices")!;
    const entry = { ...ready(extractFields()[0]!, "Canada"), profileKey: "addresses[0].country" };
    const clicked = vi.fn();
    menu.addEventListener("click", clicked);
    document.querySelector("input")!.onclick = () => {
      menu.innerHTML = `<div role="option" ${attributes}>${text}</div>`;
    };
    const attempt = fillEntry(entry, direct);
    await vi.runAllTimersAsync();
    expect((await attempt).status).toBe("blocked");
    expect(clicked).not.toHaveBeenCalled();
  });

  it("binds the preview to the displayed option label even when the value matches the old label", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <option value="Canada" label="Canada">CA</option>
      </select>`;
    const field = extractFields()[0]!;
    expect(field.options).toEqual([{ value: "Canada", text: "Canada" }]);
    const select = document.querySelector("select")!;
    select.options[1]!.label = "Germany";
    const entry = { ...ready(field, "Canada"), selectedOptionValue: "Canada" };
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(select.value).toBe("");
  });

  it("does not verify a different native value that happens to equal the reviewed label", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <option value="CA">Canada</option><option value="Canada">Germany</option>
      </select>`;
    const entry = { ...ready(extractFields()[0]!, "Canada"), selectedOptionValue: "CA" };
    const select = document.querySelector("select")!;
    select.onchange = () => { select.selectedIndex = 2; };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
  });

  it("skips an option disabled after preview rather than selecting a different value", async () => {
    document.body.innerHTML = `
      <select aria-label="Country"><option value="">Choose</option>
        <optgroup label="Countries"><option value="US">United States</option></optgroup>
      </select>`;
    const entry = { ...ready(extractFields()[0]!, "United States"), selectedOptionValue: "US" };
    document.querySelector("optgroup")!.disabled = true;
    expect((await fillEntry(entry, direct)).status).toBe("blocked");
    expect(document.querySelector("select")!.value).toBe("");
  });

  it("honours the actual owner of form-associated radios", async () => {
    document.body.innerHTML = `
      <form id="profile"><input type="radio" name="gender" value="A"></form>
      <input type="radio" form="profile" name="gender" value="B">
      <form id="other"><input type="radio" name="gender" value="B" checked></form>`;
    const field = extractFields()[0]!;
    expect(field.options?.map((option) => option.value)).toEqual(["A", "B"]);
    const entry = { ...ready(field, "B"), profileKey: "identity.gender" };
    await fillEntry(entry, direct);
    expect(Array.from(document.querySelectorAll("input"), (input) => input.checked)).toEqual([false, true, true]);
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
  });

  it("keeps a radio without an owner separate from a same-named form group", () => {
    document.body.innerHTML = `
      <input type="radio" name="gender" value="A">
      <form><input type="radio" name="gender" value="B" checked></form>`;
    const fields = extractFields();
    expect(fields[0]?.currentValue).toBeUndefined();
    expect(fields[0]?.options).toEqual([{ value: "A", text: "A" }]);
    expect(fields[1]?.currentValue).toBeTruthy();
  });

  it("leaves a text-only combobox selection untouched and omits its popup from the preview", async () => {
    document.body.innerHTML = `
      <button type="button" role="combobox" aria-label="Country" aria-controls="list">Germany</button>
      <div id="list" role="listbox"><span role="option">Canada</span></div>`;
    const fields = extractFields();
    expect(fields).toHaveLength(1);
    const button = document.querySelector("button")!;
    const opened = vi.fn();
    button.addEventListener("click", opened);
    expect((await fillEntry(ready(fields[0]!, "Canada"), direct)).status).toBe("blocked");
    expect(opened).not.toHaveBeenCalled();
  });

  it("never clicks an unowned option, submits, or synthesizes Enter on a missing menu", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <form>
        <input role="combobox" aria-label="Country" aria-controls="missing">
        <div role="listbox"><button role="option">Canada</button></div>
      </form>`;
    const input = document.querySelector("input")!;
    const onAction = vi.fn((event: Event) => event.preventDefault());
    document.querySelector("button")!.addEventListener("click", onAction);
    input.addEventListener("keydown", onAction);
    const attempt = fillEntry(ready(extractFields()[0]!, "Canada"), direct);
    await vi.runAllTimersAsync();
    expect((await attempt).status).toBe("blocked");
    expect(onAction).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("selects a delayed owned option and leaves disabled and submit controls alone", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <form><input role="combobox" aria-controls="choices" aria-label="Country">
        <div role="listbox" id="choices"></div>
      </form>`;
    const input = document.querySelector("input")!;
    const menu = document.getElementById("choices")!;
    const onAction = vi.fn((event: Event) => event.preventDefault());
    input.onclick = () => {
      setTimeout(() => {
        menu.innerHTML = `
          <button role="option">Canada</button>
          <span aria-disabled="true" role="option">Canada</span>
          <span role="option">Canada</span>`;
        menu.firstElementChild!.addEventListener("click", onAction);
        menu.children[1]!.addEventListener("click", onAction);
        menu.lastElementChild!.addEventListener("click", () => { input.value = "Canada"; });
      }, 100);
    };
    const entry = ready(extractFields()[0]!, "Canada");
    const attempt = fillEntry(entry, direct);
    await vi.runAllTimersAsync();
    expect((await attempt).status).toBe("filled");
    expect(onAction).not.toHaveBeenCalled();
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
  });

  it("waits for the requested option even if an earlier batch is visible", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <input role="combobox" aria-controls="choices" aria-label="Country">
      <div role="listbox" id="choices"><span role="option">France</span></div>`;
    const input = document.querySelector("input")!;
    input.onclick = () => {
      setTimeout(() => {
        const choice = document.createElement("span");
        choice.setAttribute("role", "option");
        choice.textContent = "Canada";
        choice.onclick = () => { input.value = "Canada"; };
        document.getElementById("choices")!.append(choice);
      }, 100);
    };
    const attempt = fillEntry(ready(extractFields()[0]!, "Canada"), direct);
    await vi.advanceTimersByTimeAsync(150);
    expect(input.value).toBe("Canada");
    expect((await attempt).status).toBe("filled");
  });

  it.each([
    ["42", "Canada", "Canada", "ok"],
    ["Canada", "Germany", "Canada", "mismatch"],
    ["Canada", "Canada", "Germany", "mismatch"]
  ])("verifies the retained combobox answer for ID %s, option %s, button %s", async (id, label, buttonText, status) => {
    document.body.innerHTML = `
      <button type="button" role="combobox" aria-controls="choices" aria-label="Country">Select</button>
      <div role="listbox" id="choices"></div>`;
    const entry = ready(extractFields()[0]!, "Canada");
    const button = document.querySelector("button")!;
    button.onclick = () => {
      const choice = document.createElement("span");
      choice.role = "option";
      choice.dataset.value = id;
      choice.textContent = "Canada";
      choice.onclick = () => {
        choice.setAttribute("aria-selected", "true");
        choice.textContent = label;
        button.textContent = buttonText;
      };
      document.getElementById("choices")!.append(choice);
    };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe(status);
  });

  it("rechecks a retained menu ID and label even if an editable combobox still shows the expected text", async () => {
    document.body.innerHTML = `
      <input role="combobox" aria-controls="choices" aria-label="Country">
      <div role="listbox" id="choices"><span role="option" data-value="42">Canada</span></div>`;
    const entry = ready(extractFields()[0]!, "Canada");
    const input = document.querySelector("input")!;
    const choice = document.querySelector<HTMLElement>("[role=option]")!;
    choice.onclick = () => {
      input.value = "Canada";
      choice.setAttribute("aria-selected", "true");
    };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
    input.dataset.value = "43";
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
    input.dataset.value = "42";
    input.setAttribute("aria-valuetext", "Germany");
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
    input.setAttribute("aria-valuetext", "Canada");
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
    choice.dataset.value = "43";
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
    choice.dataset.value = "42";
    choice.textContent = "Germany";
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
    choice.remove();
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
    input.dataset.value = "43";
    expect(verifyEntries([entry])[0]?.status).toBe("mismatch");
  });

  it.each(["another form", "another combobox", "a changed menu", "a duplicate id"])(
    "rejects menu ownership conflicts with %s", async (conflict) => {
      vi.useFakeTimers();
      document.body.innerHTML = `
        <form><input role="combobox" aria-controls="choices" aria-label="Country"></form>
        <div role="listbox" id="choices"><span role="option">Canada</span></div>`;
      const input = document.querySelector("input")!;
      const menu = document.getElementById("choices")!;
      const entry = ready(extractFields()[0]!, "Canada");
      const onAction = vi.fn();
      menu.addEventListener("click", onAction);
      if (conflict === "another form") document.body.appendChild(document.createElement("form")).append(menu);
      if (conflict === "another combobox") input.after(input.cloneNode());
      if (conflict === "a duplicate id") menu.after(menu.cloneNode(true));
      if (conflict === "a changed menu") {
        input.onclick = () => {
          menu.id = "other";
          input.setAttribute("aria-controls", "other");
        };
      }
      const attempt = fillEntry(entry, direct);
      await vi.runAllTimersAsync();
      expect((await attempt).status).toBe("blocked");
      expect(onAction).not.toHaveBeenCalled();
    }
  );

  it("does not verify a selected option in a nested unrelated listbox", () => {
    document.body.innerHTML = `
      <div role="listbox" aria-label="Country"><div role="option">France</div>
        <div role="listbox"><div role="option" aria-selected="true">Canada</div></div>
      </div>`;
    const field = extractFields()[0]!;
    expect(field.currentValue).toBeUndefined();
    expect(verifyEntries([ready(field, "Canada")])[0]?.status).toBe("cleared");
  });

  it("uses the same identifier for selection and verification in a labelled ARIA option", async () => {
    document.body.innerHTML = `
      <div role="listbox" aria-label="Country">
        <div role="option" aria-label="Canada">CA</div>
      </div>`;
    const field = extractFields()[0]!;
    const option = document.querySelector<HTMLElement>("[role=option]")!;
    option.onclick = () => option.setAttribute("aria-selected", "true");
    const entry = { ...ready(field, "CA"), selectedOptionValue: "Canada" };
    expect((await fillEntry(entry, direct)).status).toBe("filled");
    expect(verifyEntries([entry])[0]?.status).toBe("ok");
  });

  it("does not count a single unselected listbox option as a retained write", () => {
    document.body.innerHTML = '<div role="listbox" aria-label="Country"><div role="option">Canada</div></div>';
    const entry = ready(extractFields()[0]!, "Canada");
    expect(verifyEntries([entry])[0]?.status).toBe("cleared");
  });
});
