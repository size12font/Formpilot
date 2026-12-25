const icon = (name, className = "icon") =>
  `<svg class="${className}" aria-hidden="true"><use href="#icon-${name}"/></svg>`;

// This demo deliberately uses fictional details and has no network or storage API.
const profile = Object.freeze({
  firstName: "Jamie",
  lastName: "Parker",
  email: "jamie@example.com",
  phone: "+1 415 555 0132",
  city: "San Francisco",
  country: "United States",
  address: "123 Example Street",
  postcode: "94103",
  company: "Example Studio",
  role: "Product designer",
});

const forms = {
  contact: {
    title: "Nice to meet you.",
    description: "First, a few details. Sound familiar?",
    symbol: "hello",
    fields: [
      ["firstName", "First name", "Your first name"],
      ["lastName", "Last name", "Your last name"],
      ["email", "Email address", "you@example.com"],
      ["phone", "Phone number", "Your phone number"],
      ["city", "City", "Where you live"],
      ["country", "Country", "Your country"],
    ],
  },
  delivery: {
    title: "Where should we send it?",
    description: "Same home. Another address form.",
    symbol: "parcel",
    fields: [
      ["firstName", "First name", "Your first name"],
      ["lastName", "Last name", "Your last name"],
      ["address", "Street address", "Street and number"],
      ["city", "City", "Your city"],
      ["postcode", "Postal code", "Your postal code"],
      ["country", "Country", "Your country"],
    ],
  },
  application: {
    title: "Tell us about yourself.",
    description: "You know these answers by heart.",
    symbol: "next",
    fields: [
      ["firstName", "First name", "Your first name"],
      ["lastName", "Last name", "Your last name"],
      ["email", "Email address", "you@example.com"],
      ["phone", "Phone number", "Your phone number"],
      ["company", "Company", "Where you work"],
      ["role", "Job title", "What you do"],
    ],
  },
};

const shell = document.querySelector(".demo-shell");
const fieldsContainer = document.querySelector("#sample-fields");
const pilot = document.querySelector("#pilot-content");
const action = document.querySelector("#fill-action");
const installLink = document.querySelector(".install-link");
const footnote = document.querySelector("#pilot-footnote");
const announcement = document.querySelector("#demo-announcement");
const tabButtons = [...document.querySelectorAll(".form-tab")];
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let currentForm = "contact";
let state = "idle";
let selected = new Set();
let filledValues = new Map();
let runId = 0;
let toastTimer;

function setState(next) {
  state = next;
  shell.dataset.state = next;
  installLink.hidden = next !== "filled";
  action.removeAttribute("aria-disabled");
}

function announce(message) {
  announcement.textContent = message;
}

function showToast(message) {
  const toast = document.querySelector(".toast");
  clearTimeout(toastTimer);
  document.querySelector("#toast-message").textContent = message;
  toast.classList.add("is-visible");
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 3600);
}

function inputFor(key) {
  return document.querySelector(`#demo-${key}`);
}
function filledCount() {
  return [...fieldsContainer.querySelectorAll("input")].filter((input) =>
    input.value.trim(),
  ).length;
}
function updateProgress() {
  document.querySelector("#sample-progress").textContent =
    `${filledCount()} of 6 filled`;
}
function setAction(label, leading = "spark", trailing = "arrow") {
  action.innerHTML = `${icon(leading)}<span>${label}</span>${icon(trailing, "icon button-end-icon")}`;
  action.disabled = false;
}

function renderIdle() {
  setState("idle");
  pilot.innerHTML = `<h4 class="pilot-title">Oh, we know this one.</h4><p class="pilot-description">Your everyday details, ready when you are.</p><div class="profile-card"><div class="profile-header"><span class="profile-avatar" aria-hidden="true">JP</span><div><div class="profile-name">Jamie Parker</div><div class="profile-caption">YOUR SAMPLE PROFILE</div></div></div><div class="profile-lines"><span>Email</span><span>jamie@example.com</span><span>Home</span><span>San Francisco, US</span><span>Details</span><span>Only for this demo</span></div></div>`;
  setAction("Preview autofill");
  footnote.textContent = "A quick look before anything changes.";
}

function renderForm(type, notify = false) {
  runId += 1;
  currentForm = type;
  selected.clear();
  filledValues.clear();
  shell.removeAttribute("aria-busy");
  clearTimeout(toastTimer);
  document.querySelector(".toast").classList.remove("is-visible");
  const form = forms[type];
  tabButtons.forEach((tab) => {
    const active = tab.dataset.form === type;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  document
    .querySelector("#sample-panel")
    .setAttribute("aria-labelledby", `tab-${type}`);
  document
    .querySelector("#sample-form")
    .setAttribute("aria-label", `Sample ${type} form`);
  document.querySelector("#sample-title").textContent = form.title;
  document.querySelector("#sample-description").textContent = form.description;
  document.querySelector("#browser-location").textContent =
    `a-very-familiar-form / ${type}`;
  document.querySelector(".sample-symbol").innerHTML =
    `${form.symbol}<span>.</span>`;
  fieldsContainer.innerHTML = form.fields
    .map(
      ([key, label, placeholder]) =>
        `<div class="sample-field" data-field="${key}"><label for="demo-${key}">${label}</label><div class="input-wrap"><input id="demo-${key}" name="demo-${key}" type="${key === "email" ? "email" : key === "phone" ? "tel" : "text"}" placeholder="${placeholder}" autocomplete="off" spellcheck="false" maxlength="200"/>${icon("check", "field-check")}</div></div>`,
    )
    .join("");
  updateProgress();
  renderIdle();
  if (notify)
    announce(
      `${type[0].toUpperCase() + type.slice(1)} form ready. Six sample fields.`,
    );
}

function selectedEmptyFields() {
  return forms[currentForm].fields.filter(
    ([key]) => selected.has(key) && !inputFor(key).value.trim(),
  );
}

function updateReview() {
  if (filledCount() === forms[currentForm].fields.length) return showComplete();
  const count = selectedEmptyFields().length;
  setAction(
    count
      ? `Fill ${count} ${count === 1 ? "field" : "fields"}`
      : "Choose a field to fill",
  );
  action.disabled = count === 0;
  footnote.textContent = "Only the checked fields will be filled.";
  const badge = pilot.querySelector(".match-count");
  if (badge) badge.textContent = `${count} selected`;
  forms[currentForm].fields.forEach(([key]) => {
    const input = inputFor(key);
    const checked = selected.has(key) && !input.value.trim();
    input.closest(".sample-field").classList.toggle("is-matched", checked);
    const checkbox = pilot.querySelector(`[data-match="${key}"]`);
    if (checkbox) {
      checkbox.checked = checked;
      checkbox.disabled = Boolean(input.value.trim());
      checkbox
        .closest(".preview-row")
        .classList.toggle("is-skipped", checkbox.disabled);
      checkbox
        .closest(".preview-row")
        .querySelector(".preview-row-value").textContent = checkbox.disabled
        ? "Keeping your entry"
        : profile[key];
    }
  });
}

function showComplete() {
  setState("complete");
  pilot.innerHTML = `<div class="success-content"><div class="success-illustration">${icon("check")}</div><h4 class="pilot-title">Already looking good.</h4><p class="pilot-description">These fields already have details. Your entries stay exactly as you left them.</p></div>`;
  setAction("Try another form", "reset");
  footnote.textContent = "Pick a tab above to try a different form.";
  announce("All fields already have values. Nothing was changed.");
}

function preview() {
  setState("review");
  selected = new Set(
    forms[currentForm].fields
      .filter(([key]) => !inputFor(key).value.trim())
      .map(([key]) => key),
  );
  const count = selected.size;
  if (!count) return showComplete();
  pilot.innerHTML = `
    <div class="preview-header">
      <h4 class="pilot-title">A quick check.</h4>
      <span class="match-count">${count} selected</span>
    </div>
    <p class="pilot-description">Check the suggested details and choose what to fill.</p>
    <div class="preview-list">${forms[currentForm].fields.map(([key, label]) => `
      <label class="preview-row">
        <input type="checkbox" data-match="${key}" aria-label="Fill ${label.toLowerCase()}"
          aria-describedby="suggestion-${key}" />
        <span class="preview-row-label">${label}</span>
        <span class="preview-row-value" id="suggestion-${key}"></span>
      </label>`).join("")}
    </div>`;
  updateReview();
  pilot.querySelector("input:enabled")?.focus();
  announce(
    `${count} ${count === 1 ? "field" : "fields"} matched. Review the suggested details, then choose Fill.`,
  );
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fill() {
  if (state !== "review" || !selected.size) return;
  const token = ++runId;
  const matches = selectedEmptyFields();
  setState("filling");
  shell.setAttribute("aria-busy", "true");
  pilot.querySelectorAll("input").forEach((input) => {
    input.disabled = true;
  });
  setAction("Filling the boring bits…", "spark");
  // The click handler ignores the filling state. Keep keyboard focus here
  // so the next Tab reaches the installation guide after the last write.
  action.setAttribute("aria-disabled", "true");
  footnote.textContent = "One less thing on your list.";
  const stacked = window.matchMedia("(max-width: 680px)").matches;
  if (stacked && !reducedMotion.matches) {
    document.querySelector("#sample-panel").scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }
  filledValues.clear();
  for (const [key] of matches) {
    if (token !== runId) return;
    const input = inputFor(key);
    if (input.value.trim()) continue;
    const wrapper = input.closest(".sample-field");
    wrapper.classList.add("is-filling");
    if (!reducedMotion.matches) await pause(180);
    if (token !== runId) return;
    // An entry made during the animation belongs to the visitor. Keep it.
    if (!input.value.trim()) {
      input.value = profile[key];
      filledValues.set(key, profile[key]);
      wrapper.classList.add("is-filled");
    }
    wrapper.classList.remove("is-filling", "is-matched");
    updateProgress();
  }
  if (token !== runId) return;
  shell.removeAttribute("aria-busy");
  const count = filledValues.size;
  if (!count) {
    if (filledCount() === forms[currentForm].fields.length) return showComplete();
    renderIdle();
    announce("Your entries were kept. Nothing was filled.");
    return;
  }
  setState("filled");
  const result = `${count} ${count === 1 ? "field" : "fields"} filled.`;
  pilot.innerHTML = `<div class="success-content"><div class="success-illustration">${icon("check")}</div><h4 class="pilot-title">${result}</h4><p class="pilot-description">You can edit any field or undo the fill. Nothing was submitted.</p><span class="success-badge">${icon("eye")}Still yours to review</span></div>`;
  setAction("Undo fill", "reset", "reset");
  footnote.textContent = "The preview installs from source on desktop Chrome.";
  announce(`${result} Undo the fill or open the Chrome installation guide. Nothing was submitted.`);
  if (stacked && document.activeElement === action) {
    action.parentElement.scrollIntoView({ block: "nearest" });
  }
}

function undo() {
  let cleared = 0;
  filledValues.forEach((value, key) => {
    const input = inputFor(key);
    if (input && input.value === value) {
      input.value = "";
      cleared += 1;
    }
    input?.closest(".sample-field").classList.remove("is-filled", "is-matched");
  });
  filledValues.clear();
  updateProgress();
  renderIdle();
  announce(
    `Undid ${cleared} filled ${cleared === 1 ? "field" : "fields"}. Your edits were kept.`,
  );
  showToast("Fill undone. Your own edits stay put.");
}

action.addEventListener("click", () => {
  if (state === "idle") preview();
  else if (state === "review") void fill();
  else if (state === "filled") undo();
  else if (state === "complete") {
    const next =
      tabButtons[
        (tabButtons.findIndex((tab) => tab.dataset.form === currentForm) + 1) %
          tabButtons.length
      ];
    renderForm(next.dataset.form, true);
    next.focus();
  }
});

pilot.addEventListener("change", (event) => {
  const checkbox = event.target;
  if (
    !(checkbox instanceof HTMLInputElement) ||
    !checkbox.dataset.match ||
    state !== "review"
  )
    return;
  if (checkbox.checked) selected.add(checkbox.dataset.match);
  else selected.delete(checkbox.dataset.match);
  updateReview();
});

fieldsContainer.addEventListener("input", (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const wrapper = event.target.closest(".sample-field");
  wrapper.classList.remove("is-filled", "is-matched");
  // Once edited, even a later matching value is the visitor's own entry.
  filledValues.delete(wrapper.dataset.field);
  updateProgress();
  if (state === "review") return updateReview();
  if (
    (state === "filled" && !filledValues.size) ||
    (state === "complete" && !event.target.value.trim())
  ) {
    renderIdle();
    announce("Preview autofill is available again.");
  }
});

document
  .querySelector("#sample-form")
  .addEventListener("submit", (event) => event.preventDefault());
document.querySelector("#reset-demo").addEventListener("click", () => {
  renderForm(currentForm);
  announce("Demo reset. All sample fields are empty.");
});

tabButtons.forEach((tab, index) => {
  tab.addEventListener("click", () => {
    if (tab.dataset.form !== currentForm) renderForm(tab.dataset.form, true);
  });
  tab.addEventListener("keydown", (event) => {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabButtons.length;
    if (event.key === "ArrowLeft")
      next = (index - 1 + tabButtons.length) % tabButtons.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabButtons.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    tabButtons[next].focus();
    renderForm(tabButtons[next].dataset.form, true);
  });
});

const menuToggle = document.querySelector(".menu-toggle");
const navigation = document.querySelector(".site-nav");
function closeMenu() {
  menuToggle.setAttribute("aria-expanded", "false");
  navigation.classList.remove("is-open");
}
menuToggle.addEventListener("click", () => {
  const open = menuToggle.getAttribute("aria-expanded") !== "true";
  menuToggle.setAttribute("aria-expanded", String(open));
  navigation.classList.toggle("is-open", open);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".site-nav, .menu-toggle")) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    menuToggle.getAttribute("aria-expanded") === "true"
  ) {
    closeMenu();
    menuToggle.focus();
  }
});
window.matchMedia("(min-width: 681px)").addEventListener("change", closeMenu);
navigation
  .querySelectorAll("a")
  .forEach((link) => link.addEventListener("click", closeMenu));

function openHashAnswer() {
  if (location.hash === "#privacy-answer" || location.hash === "#install") {
    document.querySelector(location.hash).closest("details").open = true;
  }
}
document.querySelectorAll('a[href="#privacy-answer"], a[href="#install"]').forEach((link) =>
  link.addEventListener("click", () => {
    document.querySelector(link.hash).closest("details").open = true;
  }),
);
openHashAnswer();
window.addEventListener("hashchange", openHashAnswer);

const header = document.querySelector(".site-header");
const updateHeader = () =>
  header.classList.toggle("is-scrolled", window.scrollY > 12);
window.addEventListener("scroll", updateHeader, { passive: true });
updateHeader();

if ("IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.remove("is-waiting");
        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      });
    },
    { threshold: 0.08 },
  );
  document.querySelectorAll(".reveal").forEach((element) => {
    if (!reducedMotion.matches) element.classList.add("is-waiting");
    revealObserver.observe(element);
  });
  const sectionObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const link = navigation.querySelector(`a[href="#${entry.target.id}"]`);
        if (link) link.classList.toggle("is-active", entry.isIntersecting);
      });
    },
    { rootMargin: "-20% 0px -50% 0px" },
  );
  document
    .querySelectorAll("#how-it-works, #privacy, #questions")
    .forEach((section) => sectionObserver.observe(section));
}

renderForm("contact");
