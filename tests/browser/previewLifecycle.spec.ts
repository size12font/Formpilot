import { test, expect, expectPreviewText, fill, focusButton, preview, requestCount } from "./fixtures";

const base = "http://127.0.0.1:8765/fixtures/";
const overlay = "[data-formpilot-overlay='true']";

test("reviews the next wizard step from the preview and Escape clears the request", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "wizard/linear.html");
  await page.setViewportSize({ width: 320, height: 480 });
  const popup = await preview(page, extensionId, tabId);
  const firstId = await popup.locator("main").getAttribute("data-request-id");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("[name=given]")).toHaveValue("Avery");
  await expect(page.locator("[name=email]")).toHaveValue("");
  await focusButton(page, "Minimise preview");
  await page.keyboard.press("Enter");
  await focusButton(page, "Show FormPilot preview");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "Filled and verified 1 field.");
  await focusButton(page, "Minimise preview");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Next" }).click();
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "1 new field on this step.");
  await expect(page.locator("[name=email]")).toHaveValue("");
  await expect.poll(() => popup.evaluate(async (id) =>
    (await chrome.storage.session.getKeys()).includes("activeRequest:" + id), firstId
  )).toBe(false);
  await expect.poll(() => requestCount(popup)).toBe(1);
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("[name=email]")).toHaveValue("avery.example@example.com");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Escape");
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
  expect(page.url()).toBe(base + "wizard/linear.html");
});

test("shows newly revealed fields without rechecking a skipped one or overwriting an edit", async ({
  openTarget, extensionId
}) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.setViewportSize({ width: 320, height: 480 });
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <label>Email <input type="email" name="email"></label>
      <label>Country <select autocomplete="country">
        <option value="">Choose</option><option value="US">United States</option>
      </select></label>
      <section hidden><label>Province <input name="region"></label></section>
    </form>`;
    document.querySelector("select")!.onchange = () => { document.querySelector("section")!.hidden = false; };
  });
  await preview(page, extensionId, tabId);
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space"); // Leave email unchecked.
  await fill(page, 1, "Filled and verified 1 field.");
  const region = page.locator("[name=region]");
  await expect(region).toBeVisible();
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "1 new field on this step.");
  await expectPreviewText(page, "New · Ready");
  await expectPreviewText(page, "Already filled");
  await expect(region).toHaveValue("");
  await region.fill("My edit");
  await fill(page, 1, "Verified 0 of 1.");
  await expect(region).toHaveValue("My edit");
  await expect(page.locator("[name=email]")).toHaveValue("");
  await expect(page.locator("select")).toHaveValue("US");
  await focusButton(page, "Minimise preview");
  await page.keyboard.press("Enter");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Enter");
  await expect(page.locator(overlay)).toHaveCount(0);
});

test("keeps skipped questions unchecked when they return after an intermediate step", async ({
  openTarget, extensionId
}) => {
  const { page, tabId } = await openTarget(base + "wizard/linear.html");
  await page.locator("form").evaluate((form) => {
    form.innerHTML = '<label>Email<input type="email"></label><label>First name<input></label>';
  });
  await preview(page, extensionId, tabId);
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("input[type=email]")).toHaveValue("");

  await page.locator("form").evaluate((form) => { form.innerHTML = "<label>City<input></label>"; });
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "1 new field on this step.");
  await fill(page, 1, "Filled and verified 1 field.");
  await page.locator("form").evaluate((form) => {
    form.innerHTML = '<label>Email<input type="email"></label><label>Last name<input></label>';
  });
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "New · Ready");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("input[type=email]")).toHaveValue("");
  await expect(page.getByLabel("Last name", { exact: true })).toHaveValue("Example");
});

test("a step review never silently switches forms and can recover if the original returns", async ({
  openTarget, extensionId
}) => {
  const { page, tabId } = await openTarget(base + "wizard/linear.html");
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Filled and verified 1 field.");
  await page.evaluate(() => {
    document.querySelector("form")!.hidden = true;
    document.body.insertAdjacentHTML("beforeend", '<form id="other"><label>Email<input type="email"></label></form>');
  });
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "This form is no longer visible.");
  await page.locator("form").first().evaluate((form) => form.removeAttribute("hidden"));
  await page.getByRole("button", { name: "Next" }).click();
  await focusButton(page, "Try again");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "1 new field on this step.");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("[name=email]")).toHaveValue("avery.example@example.com");
  await expect(page.locator("#other input")).toHaveValue("");
});

test("closing during a step review prevents a late response from reopening the panel", async ({
  openTarget, extensionId
}) => {
  const { page, tabId } = await openTarget(base + "wizard/linear.html");
  const popup = await preview(page, extensionId, tabId);
  await fill(page, 1, "Filled and verified 1 field.");
  await page.locator("form").evaluate((form) => form.setAttribute("hidden", ""));
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "Checking this form for new fields");
  await page.keyboard.press("Escape");
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
  // Make the form available for the in-flight scan's next empty-page retry.
  await page.locator("form").evaluate((form) => form.removeAttribute("hidden"));
  await page.getByRole("button", { name: "Next" }).click();
  // Watch the whole two-second retry window, including transient reopenings.
  await expect(page.locator(overlay).waitFor({ state: "attached", timeout: 2_500 }))
    .rejects.toMatchObject({ name: "TimeoutError" });
  expect(await requestCount(popup)).toBe(0);
  await expect(page.locator("[name=email]")).toHaveValue("");
});

test("rechecks changed and user-filled controls before writing and reports partial success", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "password";
    input.value = "synthetic-prefill";
    document.body.append(input);
  });
  const popup = await preview(page, extensionId, tabId);
  expect(await popup.evaluate(async () =>
    JSON.stringify(await chrome.storage.session.get(null)).includes("synthetic-prefill")
  )).toBe(false);
  await page.evaluate(() => {
    document.querySelector<HTMLInputElement>("#first")!.type = "password";
    document.querySelector<HTMLInputElement>("#last")!.readOnly = true;
    document.querySelector<HTMLInputElement>("#phone")!.value = "user edit";
    document.querySelector<HTMLOptionElement>('option[value="US"]')!.disabled = true;
  });
  await fill(page, 5, "Verified 1 of 5.");
  await expect(page.locator("#first")).toHaveValue("");
  await expect(page.locator("#last")).toHaveValue("");
  await expect(page.locator("#phone")).toHaveValue("user edit");
  await expect(page.locator("#country")).toHaveValue("");
  await expect(page.locator("#email")).toHaveValue("avery.example@example.com");
});

test("reports a cleared value and does not learn it", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "hostile/clears-on-blur.html");
  const popup = await preview(page, extensionId, tabId);
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("#email")).toHaveValue("");
  expect(await popup.evaluate(async () => (await chrome.storage.local.get("cache:v2"))["cache:v2"] ?? [])).toEqual([]);
});

test("preserves a line break entered in an address preview without submitting", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = '<form><label>Street address<textarea autocomplete="street-address"></textarea></label></form>';
    document.querySelector("form")!.onsubmit = (event) => {
      event.preventDefault();
      document.body.dataset.submitted = "true";
    };
  });
  const popup = await preview(page, extensionId, tabId);
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1 Road");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Unit 4");
  await expect(page.locator("textarea")).toHaveValue("");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("textarea")).toHaveValue("1 Road\nUnit 4");
  await expect(page.locator("body")).not.toHaveAttribute("data-submitted", "true");
  expect(await popup.evaluate(async () => (await chrome.storage.local.get("cache:v2"))["cache:v2"] ?? [])).toEqual([]);
});

test("stops a write if a field requests a blank answer on focus", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = '<form><label>Email<input type="email"></label><p id="hint"></p></form>';
    const input = document.querySelector("input")!;
    input.addEventListener("focus", () => {
      document.querySelector("#hint")!.textContent = "Leave this field blank.";
      input.setAttribute("aria-describedby", "hint");
    });
    input.addEventListener("input", () => { document.body.dataset.written = "true"; });
  });
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("#hint")).toHaveText("Leave this field blank.");
  await expect(page.locator("input")).toHaveValue("");
  await expect(page.locator("body")).not.toHaveAttribute("data-written", "true");
});

test("uses a delayed owned listbox and never presses Enter or submits the form", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "aria/combobox.html");
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <input role="combobox" aria-label="Country" aria-controls="countries" />
      <div role="listbox" id="countries"></div>
      <input role="combobox" aria-label="Country" aria-controls="missing" />
    </form>`;
    const input = document.querySelector("input")!;
    document.querySelector("form")!.onsubmit = (event) => {
      event.preventDefault();
      document.body.dataset.submit = "true";
    };
    document.querySelector("form")!.onkeydown = (event) => {
      if (event.key === "Enter") document.body.dataset.enter = "true";
    };
    input.onclick = () => setTimeout(() => {
      const owner = document.querySelector("#countries")!;
      owner.innerHTML = '<button role="option">United States</button><div role="option">United States</div>';
      owner.querySelector("div")!.onclick = () => { input.value = "United States"; };
    }, 100);
  });
  await preview(page, extensionId, tabId);
  await fill(page, 2, "Verified 1 of 2.");
  await expect(page.locator("input").first()).toHaveValue("United States");
  await expect(page.locator("input").last()).toHaveValue("");
  expect(await page.evaluate(() => ({ ...document.body.dataset }))).toEqual({});
});

test("unlocks an encrypted profile and dismisses its preview on lock", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  const options = await page.context().newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const passphrase = crypto.randomUUID();
  await options.getByLabel("Given name", { exact: true }).fill("Taylor");
  await options.getByLabel("Encrypt local profile").check();
  await options.getByLabel("New passphrase").fill(passphrase);
  await options.getByLabel("Confirm passphrase").fill(passphrase);
  await options.getByRole("button", { name: "Save", exact: true }).click();
  await options.getByRole("button", { name: "Lock profile" }).click();
  await expect(options.getByRole("heading", { name: "Unlock your profile" })).toBeVisible();
  expect(await options.evaluate(async () => {
    const stored = await chrome.storage.local.get(["profile", "profile:encrypted"]);
    return !stored.profile && !!stored["profile:encrypted"];
  })).toBe(true);
  const locked = await page.context().newPage();
  await locked.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(locked.getByRole("button", { name: "Unlock profile" })).toBeEnabled();
  await options.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await options.getByRole("button", { name: "Unlock profile" }).click();
  await expect(options.getByLabel("Given name", { exact: true })).toHaveValue("Taylor");
  const popup = await preview(page, extensionId, tabId);
  await fill(page, 5, "Filled and verified 5 fields.");
  await expect(page.locator("#first")).toHaveValue("Taylor");
  await options.getByRole("button", { name: "Lock profile" }).click();
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("prefers the eligible frame and reports a removed frame instead of filling its replacement", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "frames/top.html");
  await page.locator("#top-email").fill("keep@example.invalid");
  await expect(page.frameLocator("iframe").locator("#child-email")).toBeVisible();
  const popup = await preview(page, extensionId, tabId);
  await page.evaluate(() => {
    const frame = document.querySelector("iframe")!;
    frame.replaceWith(frame.cloneNode());
  });
  await expect(page.frameLocator("iframe").locator("#child-email")).toBeVisible();
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("#top-email")).toHaveValue("keep@example.invalid");
  await expect(page.frameLocator("iframe").locator("#child-email")).toHaveValue("");
  await page.reload();
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("respects explicit radio form ownership and preserves an unrelated checked choice", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = `
      <form id="profile"><input type="radio" aria-label="Gender" name="gender" value="Female"></form>
      <input type="radio" id="associated" form="profile" name="gender" value="Non-binary">
      <input type="radio" id="separate" name="gender" value="Non-binary" checked>`;
  });
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#associated")).toBeChecked();
  await expect(page.locator("#separate")).toBeChecked();
});

test("uses a different profile field once unless Save matches is chosen", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.addInitScript(() => window.addEventListener("DOMContentLoaded", () => {
    document.body.innerHTML = '<form><label>First name<input id="name"></label></form>';
  }));
  await page.reload();
  const popup = await preview(page, extensionId, tabId);
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("f"); // Type ahead to Family name
  await expect.poll(async () => {
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    await cdp.detach();
    return nodes.find((node) => node.name?.value === "Profile field for First name" &&
      node.properties?.some((prop) => prop.name === "focused" && prop.value.value))?.value?.value;
  }).toBe("Family name");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#name")).toHaveValue("Example");
  const cache = () => popup.evaluate(async () => (await chrome.storage.local.get("cache:v2"))["cache:v2"] ?? []);
  expect(await cache()).toEqual([]);
  await focusButton(page, "Review this step");
  await page.keyboard.press("Enter");
  await expectPreviewText(page, "A new preview drops unsaved choices and edits.");
  await focusButton(page, "Go back");
  await page.keyboard.press("Enter");
  await focusButton(page, "Save matches");
  await page.keyboard.press("Enter");
  await expect.poll(cache).toMatchObject([{ mappings: [{ profileKey: "identity.familyName", source: "manual" }] }]);
  await expectPreviewText(page, "You saved this match for this form.");
  await page.reload();
  await popup.getByRole("button", { name: "Refresh preview" }).click();
  await expect(page.locator(overlay)).toHaveCount(1);
  await expectPreviewText(page, "You saved this match for this form.");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#name")).toHaveValue("Example");
});

test("skips hidden frame hosts and rechecks an embedded form before filling", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "frames/top.html");
  const child = page.frameLocator("iframe").locator("#child-email");
  await expect(child).toBeVisible();
  await page.locator("#top-email").fill("keep@example.invalid");
  const popup = await preview(page, extensionId, tabId);
  await page.locator("iframe").evaluate((host) => { host.style.opacity = "0"; });
  await fill(page, 1, "Verified 0 of 1.");
  await expect(child).toHaveValue("");
  await popup.getByRole("button", { name: "Refresh preview" }).click();
  await expect(popup.locator("main")).toHaveAttribute("data-diagnostics", /"frameCount":1/);
  await expect(popup.locator("main")).toHaveAttribute("data-diagnostics", /"ready":0/);
  await expect(page.locator("#top-email")).toHaveValue("keep@example.invalid");
});

test("keeps the preview usable inside a native modal and excludes inert forms", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.style.cssText = "transform: translateY(1px); overflow: hidden";
    dialog.innerHTML = '<form><label>Email<input type="email" id="modal-email"></label><button>Send</button></form>';
    document.body.append(dialog);
    dialog.showModal();
  });
  const popup = await preview(page, extensionId, tabId);
  await expect(popup.locator("main")).toHaveAttribute("data-diagnostics", /"extractedFields":1/);
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("#modal-email")).toHaveValue("avery.example@example.com");
  await expect(page.locator("#email")).toHaveValue("");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Escape");
  await expect(page.locator(overlay)).toHaveCount(0);
  await expect(page.locator("dialog")).toBeVisible();
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("stops when an iframe hides itself halfway through a fill", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = '<iframe src="/fixtures/frames/child.html"></iframe>';
  });
  const child = page.frameLocator("iframe");
  await child.locator("#child-email").evaluate((email) => {
    const next = document.createElement("input");
    next.autocomplete = "given-name";
    next.setAttribute("aria-label", "First name");
    email.after(next);
    email.addEventListener("input", () => { (window.frameElement as HTMLElement).style.transform = "scale(.001)"; });
  });
  await preview(page, extensionId, tabId);
  await fill(page, 2, "Verified 1 of 2.");
  await expect(child.locator("#child-email")).toHaveValue("avery.example@example.com");
  await expect(child.locator("[autocomplete=given-name]")).toHaveValue("");
});

test("does not write the first character if the frame hides on focus", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    document.body.innerHTML = '<iframe src="/fixtures/frames/child.html"></iframe>';
  });
  const email = page.frameLocator("iframe").locator("#child-email");
  await email.evaluate((input) => {
    input.addEventListener("focus", () => { (window.frameElement as HTMLElement).style.opacity = "0"; });
    input.addEventListener("input", () => { input.setAttribute("data-written", "true"); });
  });
  await preview(page, extensionId, tabId);
  await fill(page, 1, "Verified 0 of 1.");
  await expect(page.locator("iframe")).toHaveCSS("opacity", "0");
  await expect(email).toHaveValue("");
  await expect(email).not.toHaveAttribute("data-written", "true");
});

test("retires the preview when a framework removes the dialog", async ({ openTarget, extensionId }) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.innerHTML = '<label>Email<input type="email"></label>';
    document.body.append(dialog);
    dialog.showModal();
  });
  const popup = await preview(page, extensionId, tabId);
  await page.locator("dialog").evaluate((dialog) => dialog.remove());
  await expect.poll(() => requestCount(popup)).toBe(0);
});

test("takes keyboard users to a missed match and blocks overlong edits before filling", async ({
  openTarget, extensionId
}) => {
  const { page, tabId } = await openTarget(base + "plain/contact.html");
  await page.setViewportSize({ width: 320, height: 480 });
  await page.evaluate(() => {
    document.body.innerHTML = `<form>
      <label>First name<input maxlength="5"></label>
      ${'<label>Existing answer<input value="Keep"></label>'.repeat(8)}
      <label>Special request<input name="request"></label>
    </form>`;
  });
  await preview(page, extensionId, tabId);
  const cdp = await page.context().newCDPSession(page);
  const controls = async () => (await cdp.send("Accessibility.getFullAXTree")).nodes;
  const jump = async (count: number) => {
    await focusButton(page, `Next issue (${count})`);
    await page.keyboard.press("Enter");
    return (await controls()).find((node) =>
      node.properties?.some((prop) => prop.name === "focused" && prop.value.value) &&
      ["combobox", "textbox"].includes(node.role?.value)
    );
  };
  expect((await jump(1))?.name?.value).toBe("Profile field for Special request");
  await focusButton(page, "Close preview");
  await page.keyboard.press("Tab"); // Next issue
  await page.keyboard.press("Tab"); // Checkbox
  await page.keyboard.press("Tab"); // Value
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Too long");
  const fillButton = (await controls()).find((node) => node.name?.value === "Fill (1)");
  expect(fillButton?.properties?.some((prop) => prop.name === "disabled" && prop.value.value)).toBe(true);
  const invalid = await jump(2);
  expect(invalid?.name?.value).toBe("Value for First name");
  expect(invalid?.description?.value).toContain("at most 5 characters");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Sam");
  await fill(page, 1, "Filled and verified 1 field.");
  await expect(page.locator("input").first()).toHaveValue("Sam");
  await expect(page.locator("input").last()).toHaveValue("");
  await cdp.detach();
});
