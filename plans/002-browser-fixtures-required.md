# Plan 002: Make browser fixture flows a required verification gate

> Executor: follow steps, run checks, touch only scoped files. Reviewer updates index. STOP on scope drift or repeated verification failure.

## Status
- Priority: P1
- Effort: S
- Risk: MED
- Depends on: plan 001
- Category: tests
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

`pnpm verify` covers TypeScript, Vitest, and build but skips packaged-extension behavior. Existing deterministic Playwright fixtures exercise popup/background/content routing, cross-origin frames, safety policy, reactive replacement, and form scoping.

## Current state

- `package.json:15` defines `test:browser:fixtures`.
- `package.json:17` defines `verify` without that script.
- `tests/browser/extensionFlows.spec.ts:47-97` contains four critical flows.
- `tests/browser/complexControls.spec.ts:3-30` covers scoping and protected controls.

## Commands

`pnpm compile`, `pnpm test`, `pnpm test:browser:fixtures`, and `pnpm verify` must all exit 0.

## Scope

In scope: `package.json`, `README.md` only if command documentation changes.
Out of scope: browser test assertions, fixtures, extension source, public-site QA.

## Steps

1. Add deterministic fixture-browser suite to `verify` after compile/unit tests and build in an order that avoids redundant builds where practical.
2. Keep public-site QA outside blocking verification.
3. Update README verification description to name suite types without brittle test counts.

## Done criteria

- `pnpm verify` runs Playwright fixture specs and exits 0.
- README accurately describes all required gates.
- No files outside scope changed.

## STOP conditions

- Required gate needs network/public sites.
- Avoiding duplicate build requires changing WXT or test code.

## Maintenance

CI should later call only `pnpm verify`; Playwright browser installation must be explicit in CI setup.
