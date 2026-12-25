import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFillPlan } from "@/background/mappingEngine";
import { createRequestRecord } from "@/background/requestStore";
import { planForStep } from "@/background/stepReview";
import { extractFields } from "@/content/extractor";
import { QA_PROFILE } from "@/shared/qaProfile";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 30));
  document.body.innerHTML = `<form id="order">
    <label>Email <input type="email"></label>
    <label><span>First name</span><input id="person"></label>
  </form><form id="other"><label>City<input></label></form>`;
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function scan() {
  const fields = extractFields();
  const plan = await createFillPlan({
    fields, profile: QA_PROFILE, url: "https://example.test/", pageTitle: "Order", pageLang: "en"
  });
  return createRequestRecord({ tabId: 1, requestId: crypto.randomUUID(), topDocumentId: "local-document", fields, plan });
}

const formKey = "form:order";
async function refresh(previous: Awaited<ReturnType<typeof scan>>) {
  const { fields, plan } = await scan();
  return planForStep({ previous, formKey }, fields.filter((f) => f.formKey === formKey), plan);
}

it("moves a changed question first, re-matches a reused input and excludes other forms", async () => {
  const previous = await scan();
  const old = previous.plan.entries.find((entry) => entry.label === "First name")!;
  old.value = "Temporary";
  document.querySelector("span")!.textContent = "Last name";
  const next = await refresh(previous);
  expect(next?.forms).toHaveLength(1);
  expect(next?.entries).toMatchObject([
    { label: "Last name", value: "Example", newOnStep: true },
    { label: "Email", newOnStep: false }
  ]);
  expect(next?.entries[0]?.fieldId).not.toBe(old.fieldId);
  expect(old.value).toBe("Temporary");
});

it("ignores a change in adjacent text when the actual question stays the same", async () => {
  const previous = await scan();
  previous.fields.forEach((field) => { field.nearbyText = "Earlier note"; });
  const next = await refresh(previous);
  expect(next?.entries.map((entry) => entry.newOnStep)).toEqual([false, false]);
});

it("requires a new preview if another form takes the same ID and position", async () => {
  const previous = await scan();
  const form = document.querySelector("form")!;
  form.replaceWith(form.cloneNode(true));
  expect(await refresh(previous)).toBeNull();
});
