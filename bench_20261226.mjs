// Node 22.23+. Run through with_bench_lock.zsh. Arguments select individual cases.
// Example: "$LOCK" node bench_20261226.mjs contact german mapper
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { getCountries } from "libphonenumber-js";
import { JSDOM } from "jsdom";

// Resolve the extension's relative TypeScript imports without a build or a dev server.
const source = new URL("./src/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(source) && specifier.startsWith(".")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  }
});
const { createFillPlan } = await import("./src/background/mappingEngine.ts");
const { extractFields } = await import("./src/content/extractor.ts");
const { QA_PROFILE } = await import("./src/shared/qaProfile.ts");
const { countryIso2 } = await import("./src/shared/countries.ts");
const { bestFuzzyOption } = await import("./src/shared/fuzzy.ts");
globalThis.chrome = { storage: { local: { get: async () => ({}) } } };

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const fixtures = [
  "plain/contact", "german/anmeldung", "payment/sensitive", "hostile/clears-on-blur",
  "aria/combobox", "wizard/linear", "legacy/table-layout"
].map((name) => read(`fixtures/${name}.html`));
const { window } = new JSDOM();
for (const key of [
  "document", "Element", "HTMLElement", "NodeFilter", "ShadowRoot", "Document", "HTMLInputElement",
  "HTMLTextAreaElement", "HTMLSelectElement", "HTMLButtonElement", "getComputedStyle", "innerWidth",
  "scrollX", "scrollY"
]) globalThis[key] = window[key];
const rect = new window.DOMRect(0, 0, 200, 32);
window.Element.prototype.getClientRects = () => [rect];
window.Element.prototype.getBoundingClientRect = () => rect;

function load(html) {
  document.body.innerHTML = html.replace(/^.*?<body[^>]*>/s, "").replace(/<\/body>.*$/s, "");
}
function plan(fields, pageLang = "en") {
  const options = {
    fields, profile: QA_PROFILE, url: "https://example.invalid/form", pageLang, pageTitle: "Fixture"
  };
  return () => createFillPlan(options);
}

const cases = new Map();
function add(name, repeats, run, check) {
  cases.set(name, { repeats, run, check });
}
for (const [i, name] of ["contact", "german"].entries()) {
  load(fixtures[i]);
  add(name, 120, plan(extractFields(), i === 0 ? "en" : "de"), ({ entries }) => {
    assert.equal(entries.length, 5);
    assert.equal(entries.at(-1).selectedOptionValue, "US");
  });
}

const examples = JSON.parse(read("scripts/typesafe/fixtures.json"));
for (const [name, copies] of [["mapper", 1], ["large", 20]]) {
  const fields = Array.from({ length: copies }, (_, i) => examples.map(({ id, field }) => ({
    id: `${i}-${id}`, formKey: `form-${i}`, frameId: 0, tag: "input", nearbyText: "",
    sectionHeading: null, bbox: { x: 0, y: 0, w: 100, h: 20 }, ...field
  }))).flat();
  add(name, 120 / copies, plan(fields), ({ entries, forms }) => {
    assert.equal(forms.length, copies);
    assert.ok(forms.every((form) => form.fieldCount === examples.length));
    assert.equal(entries.length, fields.length);
    entries.forEach((entry, i) => assert.equal(
      entry.status === "ready" ? entry.profileKey : "SKIP", examples[i % examples.length].expected
    ));
  });
}

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const options = getCountries().map((value) => ({ value, text: regions.of(value) }));
const ambiguous = [...options, { text: "United States", value: "other" }];
add("options", 60, () => [
  bestFuzzyOption("United States", options, 1)?.option.value,
  bestFuzzyOption("No such country", options, 1),
  bestFuzzyOption("United States", ambiguous, 1)
], (result) => assert.deepEqual(result, ["US", null, null]));
add("countries", 80, () => [
  countryIso2("United States"), countryIso2("Vereinigte Staaten", "de"),
  countryIso2("Alemanha", "pt-PT"), countryIso2("USA"), countryIso2("Unknown")
], (result) => assert.deepEqual(result, ["US", "US", "DE", "US", ""]));

add("fixtures", 3, () => fixtures.map((html) => {
  load(html);
  return extractFields().length;
}), (result) => assert.deepEqual(result, [5, 5, 4, 1, 1, 1, 2]));
const rows = Array.from({ length: 100 }, (_, i) =>
  `<label for="email-${i}">Email ${i}</label><input id="email-${i}" type="email">`
);
add("labels", 1, () => {
  load(`<form><h1>Contacts</h1>${rows.join("")}</form>`);
  return extractFields();
}, (fields) => {
  assert.equal(fields.length, rows.length);
  fields.forEach((field, i) => assert.equal(field.label, `Email ${i}`));
});

const selected = process.argv.slice(2);
for (const name of selected.length ? selected : cases.keys()) {
  assert.ok(cases.has(name), `Unknown case: ${name}`);
  const { repeats, run, check } = cases.get(name);
  const samples = [];
  for (let i = -2; i < 7; i++) {
    let result;
    const start = performance.now();
    for (let j = 0; j < repeats; j++) result = await run();
    const elapsed = (performance.now() - start) / repeats;
    check(result);
    if (i >= 0) samples.push(elapsed);
  }
  const medianMs = samples.toSorted((a, b) => a - b)[3];
  console.log(JSON.stringify({ name, repeats, medianMs, samples }));
}
window.close();
