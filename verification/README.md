# Formpilot: verification

Requires Python 3.11 or newer.
Run from the project root:

```sh
python3 verification/verify.py
```

Use `--list` to inspect the checks or `--only <id>` to run one.

The command runs retained extension journeys against local synthetic fixture forms.

| Check | What must work | Evidence level |
| --- | --- | --- |
| `preview-fill` | Preview and fill a plain form through the extension popup | extension browser |
| `frames` | Fill top and cross-origin frames without collisions | extension browser |
| `protected` | Leave policy-protected controls unchanged | extension browser |

Each run keeps logs and a JSON summary under `verification/evidence/<timestamp>/`.
The most recent summary is `verification/evidence/latest.json`.
Exit codes are 0 for passed, 1 for failed, 2 for blocked, and 130 for an interrupted run.
Interrupting a run stops its remaining checks.
A failure in setup blocks the journeys; it never produces a passing result.

## Existing coverage

Retained Playwright fixture flows already cover preview/fill, cross-origin frames, protected controls, long previews, and controlled fields.

## Coverage limits

No public form is submitted.
This verifies the local fixture flows, not every third-party website.

## Runtime prerequisites

Requires the existing pnpm dependencies and Playwright Chromium installation.
The command builds the QA extension and uses local fixture servers on ports 8765 and 8766.
Those ports must be available.
