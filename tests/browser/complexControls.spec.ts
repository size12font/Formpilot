import { test, expect, fill, preview } from "./fixtures";

test("skips clipped fields before preview and on focus but fills a scrollable field", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <div style="overflow:hidden;height:0"><input type="email" aria-label="Email" id="clipped"></div>
      <div style="overflow:clip"><input type="email" aria-label="Email" id="collapsing"></div>
      <div style="height:40px;overflow:auto">
        <div style="height:120px"></div><input type="email" aria-label="Email" id="reachable">
      </div>
    </form>`;
    const input = document.querySelector<HTMLInputElement>("#collapsing")!;
    input.onfocus = () => { input.parentElement!.style.height = "0"; };
  });
  await preview(page, extensionId, tabId);
  await fill(page, 2, "Verified 1 of 2.");
  await expect(page.locator("#clipped")).toHaveValue("");
  await expect(page.locator("#collapsing")).toHaveValue("");
  await expect(page.locator("#reachable")).toHaveValue("avery.example@example.com");
});

test("reviews a single form when a hidden control named id masks each form's ID", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `
      <form id="sender"><input name="id" type="hidden"><label>Email<input type="email"></label></form>
      <form id="recipient"><input name="id" type="hidden"><label>Email<input type="email"></label></form>`;
  });
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Filled and verified 1 field.");
  const answers = await page.locator("input[type=email]").evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value)
  );
  expect(answers.sort()).toEqual(["", "avery.example@example.com"]);
});

test("verifies an opaque combobox ID and detects a selected answer that changes later", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/aria/combobox.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <button type="button" role="combobox" aria-label="Country" aria-controls="first">Select</button>
      <div role="listbox" id="first"></div>
      <input role="combobox" aria-label="Country" aria-controls="second">
      <div role="listbox" id="second"></div>
    </form>`;
    for (const control of document.querySelectorAll<HTMLElement>("[role=combobox]")) {
      control.onclick = () => {
        const menu = document.getElementById(control.getAttribute("aria-controls")!)!;
        menu.innerHTML = '<span role="option" data-value="42">United States</span>';
        const choice = menu.querySelector("span")!;
        choice.onclick = () => {
          choice.setAttribute("aria-selected", "true");
          if (control instanceof HTMLInputElement) {
            control.value = "United States";
            setTimeout(() => { choice.textContent = "Germany"; }, 800);
          } else control.textContent = "United States";
        };
      };
    }
  });
  await preview(page, extensionId, tabId);
  await fill(page, 2, "Verified 1 of 2.");
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  const statuses = nodes.filter((node) => node.role?.value === "checkbox" && node.name?.value === "Country")
    .map((node) => node.description?.value);
  expect(statuses).toEqual(["Filled", "Value changed"]);
  await expect(page.locator("button[role=combobox]")).toHaveText("United States");
  await expect(page.locator("input")).toHaveValue("United States");
  await expect(page.locator("#second [aria-selected=true]")).toHaveText("Germany");
});

test("scopes complex stack forms and keeps protected controls manual", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget("http://127.0.0.1:8765/fixtures/stacks/complex.html");
  const popup = await preview(page, extensionId, tabId);
  await expect(popup.locator("main")).toHaveAttribute("data-diagnostics", /"selectedFormKey":"[^"]+form:contact"/);
  await fill(page, 4, "Filled and verified 4 fields.");

  await expect(page.locator("#company")).toHaveValue("Example Labs");
  await expect(page.locator("#full-name")).toHaveValue("Avery Rowan Example");
  await expect(page.locator("#postal")).toHaveValue("94105");
  await expect(page.locator("#newsletter-email")).toHaveValue("");
  await expect(page.locator("#newsletter-consent")).not.toBeChecked();
  await expect(page.locator("#trap")).toHaveValue("");
});

test("fills a floating dialog mounted in a closed shadow root", async ({
  openTarget,
  extensionId
}) => {
  const { page, tabId } = await openTarget(
    "http://127.0.0.1:8765/fixtures/regressions/closed-shadow-dialog.html"
  );
  await preview(page, extensionId, tabId);
  await fill(page, 3, "Filled and verified 3 fields.");

  const values = await page.evaluate(() =>
    (window as typeof window & {
      readClosedDialog: () => { first: string; last: string; postal: string };
    }).readClosedDialog()
  );
  expect(values).toEqual({ first: "Avery", last: "Example", postal: "94105" });
});
