# Plan 001: Keep routine browser tests from dirtying the worktree

> Executor: follow steps, run checks, touch only scoped files. Reviewer updates index. STOP on scope drift or repeated verification failure.

## Status
- Priority: P1
- Effort: S
- Risk: LOW
- Depends on: none
- Category: dx
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

Playwright currently overwrites tracked `qa-results/browser-fixtures.json` and creates untracked `test-results/`. Routine verification must be repeatable without changing committed QA evidence.

## Current state

- `playwright.config.ts:8` points JSON reporter at tracked `qa-results/browser-fixtures.json`.
- `.gitignore` omits `test-results/` and any routine Playwright output directory.
- Dated files under `qa-results/2026-07-10/` are intentional evidence and must remain tracked.

## Commands

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm compile` | exit 0 |
| Browser fixtures | `pnpm test:browser:fixtures` | exit 0 |
| Worktree check | `git status --short` | no generated browser artifacts outside ignored paths |

## Scope

In scope: `.gitignore`, `playwright.config.ts`, `package.json` only if a dedicated evidence reporter script is necessary.
Out of scope: deleting or modifying tracked `qa-results/**`; test behavior; source code.

## Steps

1. Add `test-results/` and a dedicated routine Playwright results path to `.gitignore`.
2. Change default Playwright JSON reporter to an ignored path such as `test-results/browser-fixtures.json`.
3. Preserve explicit committed QA evidence workflow; do not overwrite existing evidence during routine tests.
4. Run browser fixtures, then prove tracked QA files are unchanged with `git diff -- qa-results`.

## Tests and done criteria

- `pnpm compile` passes.
- `pnpm test:browser:fixtures` passes.
- `git diff -- qa-results` is empty.
- No files outside scope changed.

## STOP conditions

- Browser runner requires changing test assertions or extension source.
- Existing tracked QA evidence must be deleted to make test pass.

## Maintenance

Keep dated sealed QA evidence explicit; routine local output stays ignored.
