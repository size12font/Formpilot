# Plan 005: Wait for missing child-frame contexts during recovery

> Executor: follow steps, run checks, touch only scoped files. Reviewer updates index. STOP on Chrome API incompatibility.

## Status
- Priority: P1
- Effort: S
- Risk: LOW
- Depends on: plan 002
- Category: bug
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

Recovery starts when DOM iframe count exceeds discovered children, but polling returns immediately because already-known top frame exists. Slow child contexts remain omitted from extraction.

## Current state

- `ensureFrameContexts` computes `iframeCount` and `childCount` at `frameCoordinator.ts:89-97`.
- Recovery loop returns on `frames.some(isTop)` at lines 98-108.
- `extractAllFrames` only extracts returned contexts at lines 168-176.
- `tests/integration/frameRouting.test.ts` is existing mock pattern.

## Commands

`pnpm compile`, `pnpm test -- tests/integration/frameRouting.test.ts`, `pnpm test`, `pnpm verify` all exit 0.

## Scope

In scope: `src/background/frameCoordinator.ts`, `tests/integration/frameRouting.test.ts`, browser fixture test only if needed to cover delayed child context.
Out of scope: frame ID format, message schemas, iframe permissions, cross-origin policy.

## Steps

1. Add fake-timer test: top frame exists, DOM reports child, child context appears on later poll; ensure returned frames include child.
2. Poll until top exists and discovered child count reaches observable target, or bounded timeout expires.
3. Account for inaccessible frames by preserving bounded fallback; never wait indefinitely.
4. Run required browser fixtures.

## Done criteria

- Regression test fails before/fixes after.
- Existing frame routing and browser fixture tests pass.
- Recovery remains bounded.
- No files outside scope changed.

## STOP conditions

- Chrome runtime contexts cannot represent accessible child frames in target Chrome 138.
- Fix requires permission or manifest changes.

## Maintenance

DOM iframe count is an upper bound; cross-origin/inaccessible frames require timeout fallback.
