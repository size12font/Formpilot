# Plan 004: Preserve all profile array entries during edits

> Executor: follow steps, run checks, touch only scoped files. Reviewer updates index. STOP on schema ambiguity.

## Status
- Priority: P1
- Effort: S
- Risk: LOW
- Depends on: plan 003
- Category: bug
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

Profile schema supports multiple emails, phones, and addresses. Editor displays first item, but its update helpers replace each whole array with one element, silently discarding imported secondary data.

## Current state

- `updateEmail` replaces `emails` at `ProfileEditor.tsx:81-88`.
- `updatePhone` replaces `phones` at lines 91-99.
- `updateAddress` replaces `addresses` at lines 101-106.
- Import accepts full profile arrays at lines 150-156.

## Commands

`pnpm compile`, targeted component/helper tests, `pnpm test`, `pnpm verify` all exit 0.

## Scope

In scope: `src/options/ProfileEditor.tsx`; a new options editor test file; small pure helper module under `src/options/` if needed for testability.
Out of scope: full UI for adding/removing/reordering entries; profile schema changes; storage lifecycle.

## Steps

1. Add regression tests using profiles with 2+ emails, phones, and addresses.
2. Update only index 0 while retaining remaining entries verbatim. If array is empty, create first fallback entry.
3. Verify import then edit then save preserves all secondary entries.

## Done criteria

- Tests prove secondary entries remain deep-equal after primary edits.
- Empty-array edit still creates valid primary item.
- `pnpm verify` passes.
- No files outside scope changed.

## STOP conditions

- Plan 003 changes editor state API incompatibly; refresh plan before work.
- Test requires introducing a new UI framework.

## Maintenance

Future multi-entry UI should reuse index-preserving helpers rather than replace arrays.
