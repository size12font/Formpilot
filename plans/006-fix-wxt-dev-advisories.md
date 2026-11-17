# Plan 006: Remove critical and high WXT dev-chain advisories

> Executor: follow steps, run checks, touch only scoped files. Reviewer updates index. STOP if only unsafe broad overrides work.

## Status
- Priority: P1
- Effort: M
- Risk: MED
- Depends on: plan 002
- Category: migration
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

Production audit reports critical `shell-quote` and high `tmp` advisories through WXT → web-ext-run. They affect local development/build tooling, not shipped extension runtime, but should not remain in trusted build path.

## Current state

- `package.json:23` declares `wxt` `^0.20.7`; lock resolves WXT 0.20.27.
- `pnpm-lock.yaml:4856-4875` locks `web-ext-run@0.2.4`, `tmp@0.2.5`, `fx-runner@1.4.0`.
- `pnpm-lock.yaml:3808-3812` locks `shell-quote@1.7.3`.
- Audit command: `pnpm audit --prod --audit-level high`.

## Commands

`pnpm install --lockfile-only` as needed; `pnpm audit --prod --audit-level high`; `pnpm compile`; `pnpm test`; `pnpm test:browser:fixtures`; `pnpm build`; `git diff -- dist` must be empty because dist is ignored/untracked output.

## Scope

In scope: `package.json`, `pnpm-lock.yaml`.
Out of scope: unrelated Zod/Vitest/TypeScript major upgrades; source changes; generated dist commits.

## Steps

1. Determine whether latest compatible WXT resolves patched transitives. Prefer direct WXT update.
2. If not, use narrow pnpm overrides only for `shell-quote >=1.8.4` and `tmp >=0.2.6`, after verifying web-ext-run compatibility. Document overrides in package.json.
3. Regenerate lockfile deterministically.
4. Require audit to report zero critical/high advisories for these paths.
5. Run full compile/unit/browser/build verification and inspect generated manifest for unchanged permissions, background module, minimum Chrome, and content-script matches.

## Done criteria

- `pnpm audit --prod --audit-level high` has no critical/high findings.
- Required gates pass.
- Generated manifest security-relevant fields remain unchanged.
- Only manifest and lockfile changed.

## STOP conditions

- Patched versions break WXT build/dev behavior.
- Audit can only be silenced rather than dependency graph fixed.
- Resolution requires unrelated major framework migrations.

## Maintenance

Remove overrides once upstream WXT resolves patched versions directly.
