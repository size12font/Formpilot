<div align="center">

# FormPilot

**Preview-first, local form filling for Chrome.**

[![Chrome 138+](https://img.shields.io/badge/Chrome-138%2B-4285F4.svg)](wxt.config.ts)
[![WXT](https://img.shields.io/badge/built%20with-WXT-7c3aed.svg)](https://wxt.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](package.json)
[![Local only](https://img.shields.io/badge/profile-local%20only-16a34a.svg)](#privacy-and-safety)
[![License: MIT](https://img.shields.io/badge/license-MIT-111827.svg)](LICENSE)

</div>

FormPilot reads the current page, maps your local profile to eligible fields, and shows every proposed value before filling. It is designed to save typing without turning control over to an opaque automation flow.

![FormPilot previewing mapped fields beside a demo project form](docs/images/formpilot-preview.png)

> **Project status:** active early preview. Install from source; FormPilot is not currently distributed through the Chrome Web Store.

## What makes it different

- **Preview before fill** — inspect, disable, or correct every mapped field.
- **Local profile** — profile data stays in Chrome local storage with optional AES-GCM encryption.
- **No cloud fallback** — uses Chrome's built-in Prompt API when available and a deterministic local mapper otherwise.
- **Safety-aware** — skips passwords, payments, OTPs, banking details, uploads, consent controls, honeypots, and other protected fields.
- **Preserves intent** — prefilled values are not overwritten by default.
- **Handles real pages** — supports labels, nearby text, open shadow roots, same-origin frames, multi-form pages, and common custom controls.
- **Verify after fill** — checks the resulting DOM value and surfaces failures instead of reporting false success.

## Install from source

Requirements: Chrome 138+, Node.js 22+, and pnpm 10+.

```bash
git clone https://github.com/size12font/Formpilot.git
cd Formpilot
pnpm install
pnpm build
```

Then open `chrome://extensions`:

1. Enable **Developer mode**.
2. Choose **Load unpacked**.
3. Select `dist/chrome-mv3`.
4. Open FormPilot and choose **Create profile**.
   Start with a name or email and choose **Save**.

## Use

1. Open a page containing a form.
2. Open FormPilot and choose **Preview this form**, or press `Command-Shift-Y` on macOS or `Ctrl-Shift-Y` elsewhere.
3. If the page contains several forms, check the form and any embedded site's origin in the picker.
4. Uncheck fields to skip them or edit a proposed text value for this fill only.
   To reuse a different profile field, choose it in the dropdown and select **Save matches**.
5. Choose **Fill** and review the verification results.
   FormPilot leaves submission to you.
   Press Escape while the preview has focus to close it.
6. On a multi-step form, advance the page yourself and preview the next step again.

## Local profile

<details>
<summary>See the profile editor</summary>

![FormPilot local profile editor populated with synthetic QA data](docs/images/formpilot-profile.png)

</details>

Profiles can include identity, contact, address, document, work, and custom fields. The screenshot uses the repository's synthetic QA profile; it contains no real personal data.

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
Local matches store field fingerprints and profile keys so they can be reused without saving the filled values.
Deleting the profile also clears its settings and saved matches.

The extension requests broad host access because form extraction and filling happen on the page you explicitly activate. FormPilot still applies these write boundaries:

- never submits, purchases, books, uploads, registers, or solves CAPTCHAs;
- skips sensitive, hidden, honeypot, file, password, payment, consent, and OTP controls;
- preserves prefilled fields;
- previews proposed writes and verifies the result.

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
```

The fixture command builds with a synthetic profile.
The production check rebuilds without that fallback and tests setup, a one-time edit and deletion in a fresh Chromium profile.
Run the production check or `pnpm build` before loading the extension for personal use.

The latest sealed real-site matrix covers **100 sites across 36 countries**: **85 pass, 15 safe partial, 0 fail, and 0 submissions**. “Safe partial” means the page was reachable but no safe actionable field remained. See the [remediation summary](qa-results/2026-07-10/remediation-summary.md) and [full QA report](qa-results/2026-07-10/in-the-wild-report.md).

## Recreate README screenshots

```bash
pnpm build:qa
node scripts/serve-fixtures.mjs --host=127.0.0.1 --port=8765
node scripts/capture-readme-screenshots.mjs
```

The QA build injects synthetic `Example` data only.

## Contributing

Issues and focused pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for tests and safety expectations. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

## License

MIT © FormPilot contributors.
