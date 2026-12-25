<div align="center">

# FormPilot

**Preview-first, local form filling for Chrome.**

[![Chrome 138+](https://img.shields.io/badge/Chrome-138%2B-4285F4.svg)](wxt.config.ts)
[![WXT](https://img.shields.io/badge/built%20with-WXT-7c3aed.svg)](https://wxt.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](package.json)
[![Local only](https://img.shields.io/badge/profile-local%20only-16a34a.svg)](#privacy-and-safety)
[![License: MIT](https://img.shields.io/badge/license-MIT-111827.svg)](LICENSE)

</div>

FormPilot matches the fields on a web page to your local profile.
Review the proposed values, choose what to fill and submit the form yourself.

![FormPilot previewing mapped fields beside a demo project form](docs/images/formpilot-preview.png)

> **Early preview.** Install from source.
> FormPilot is not currently available in the Chrome Web Store.

## What makes it different

- Review, uncheck or correct each suggested value before filling.
- Keep your profile in Chrome local storage with optional AES-GCM encryption.
- Use Chrome’s on-device Prompt API when available or fall back to local matching rules.
- Preview one form at a time, including forms inside visible frames, shadow roots and native dialogs.
- See which values the page kept, changed or rejected.

## Install from source

You need Chrome 138+, Node.js 22+ and pnpm 10+.

```bash
git clone https://github.com/size12font/Formpilot.git
cd Formpilot
pnpm install --frozen-lockfile
pnpm build
```

Open `chrome://extensions` and follow these steps.

1. Enable **Developer mode**.
2. Choose **Load unpacked**.
3. Select `dist/chrome-mv3`.
4. Open FormPilot and choose **Create profile**.
   Start with a name or email and choose **Save**.

## Use

1. Open a page containing a form.
2. Open FormPilot and choose **Preview this form**, or press `Command-Shift-Y` on macOS or `Ctrl-Shift-Y` elsewhere.
3. If the page contains several forms, choose the one you want.
   For embedded forms, check the site shown above the fields before filling.
4. Uncheck fields to skip them or edit a proposed text value for this fill only.
   Use **Next issue** when available to jump to a field that needs attention.
   A different dropdown choice applies once unless you choose **Save matches**.
   You can save that choice before or after the fill.
   The preview identifies matches you saved for this form.
5. Choose **Fill** and review the verification results.
   FormPilot leaves submission to you.
   Press Escape while the preview has focus to close it.
6. On a multi-step form, choose **Minimise** if the preview covers the next button.
   Advance the form yourself, then choose **Review this step**.
   New questions appear first and previously seen questions start unchecked.
   Check your choices and choose **Fill** again.
   If the site opens another page or replaces the form, start a fresh preview.

## Local profile

<details>
<summary>See the profile editor</summary>

![FormPilot local profile editor populated with synthetic QA data](docs/images/formpilot-profile.png)

</details>

The editor starts with name and contact details.
Expand the optional sections to add personal details, addresses, documents, work or custom fields.
When importing JSON, review any additional contacts and addresses before saving.
Saving an import replaces your profile and clears saved matches.
Automatic suggestions use the primary email, phone and address in each group, or the first entry if none is marked primary.
If several entries in a group are marked primary, choose one under **Automatic suggestions** and save the profile.
The preview numbers repeated choices to match the editor.
The screenshot uses the repository’s synthetic QA profile.

## Privacy and safety

FormPilot does not send profile or form data to an external mapping service.
When Chrome's on-device model supports images, FormPilot may use a local screenshot of the active tab to help match fields.
A site can read the values you fill before you submit, so use FormPilot only on pages you trust.

Optional profile encryption uses a passphrase-derived AES-GCM key.
Chrome keeps the passphrase in extension session storage until you lock the profile or restart Chrome.
FormPilot cannot recover a lost passphrase.
JSON exports are readable even when the saved profile is encrypted.

Preview records include proposed values in extension session storage and expire after 15 minutes.
Closing the preview or locking the profile retires the request.
FormPilot can remember verified suggestions and matches you save explicitly.
It stores hashed field identifiers and profile keys locally, without saving the filled values in that cache.
For embedded forms, saved matches apply only on the same host site.
Deleting the profile also clears its settings and saved matches.

The extension requests broad host access so its content scripts can run in web pages and embedded forms.
A preview starts when you use the popup, keyboard shortcut or context menu.
**Review this step** scans again without taking a screenshot of the open preview.

- FormPilot leaves submission, purchases, bookings, uploads, registration and CAPTCHAs to you.
- It skips protected fields such as passwords, payment and banking details, one-time codes, consent controls and hidden traps.
- It checks for existing answers and changed controls before writing.
- It checks the page again after filling, including a delayed check for values the page cleared or rejected.

## Architecture

```mermaid
flowchart LR
  A["Popup / keyboard command"] --> B["Background orchestrator"]
  B --> C["DOM extraction across frames"]
  C --> D["Local mapping engine"]
  D --> E["Editable preview overlay"]
  E --> F["Actuate selected fields"]
  F --> G["Verify DOM values"]
```

| Path | Responsibility |
| --- | --- |
| [`src/content`](src/content) | Field extraction, labels, preview overlay, actuation, and verification |
| [`src/background`](src/background) | Request orchestration, frame routing, mapping, Prompt API adapter, and signature cache |
| [`src/options`](src/options) | Local profile editor and encryption settings |
| [`src/shared`](src/shared) | Profile model, transforms, safety policy, storage, and message contracts |
| [`fixtures`](fixtures) | Safe local forms for browser QA |
| [`tests`](tests) | Unit, integration, characterization, and extension-browser coverage |

## Quality gates

```bash
pnpm verify
pnpm test:browser:fixtures
pnpm test:browser:production
pnpm test:browser:site
```

The fixture command builds **FormPilot (QA)** with a synthetic profile in `.output/qa/chrome-mv3`.
It leaves the personal build in `dist/chrome-mv3` alone.
The production check rebuilds without that fallback and tests setup, one-time edits, imports and deletion in fresh Chromium profiles.
The website check builds the standalone demo and tests the keyboard path to its installation guide.

The [July 2026 report](qa-results/2026-07-10/in-the-wild-report.md) and [remediation summary](qa-results/2026-07-10/remediation-summary.md) describe an earlier build.
The historical pass count measured attempts and cannot establish how many values stayed on the page.
The separate public-site harness now requires a verified result for every selected field and writes a fresh report under `test-results/`.
The local checks above use synthetic data and do not run that public-site matrix.

## Recreate README screenshots

Build with the synthetic profile and start the local fixture server.

```bash
pnpm build:qa
node scripts/serve-fixtures.mjs --host=127.0.0.1 --port=8765
```

In another terminal, run `node scripts/capture-readme-screenshots.mjs`.
Stop the server when the screenshots are ready.

## Contributing

Issues and focused pull requests are welcome.
Read [CONTRIBUTING.md](CONTRIBUTING.md) for tests and safety expectations.
Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

## License

MIT © FormPilot contributors.
