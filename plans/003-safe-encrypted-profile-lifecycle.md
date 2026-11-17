# Plan 003: Make encrypted-profile lifecycle atomic and unlock-safe

> Executor: follow steps, run every verification, touch only scoped files. Reviewer updates index. STOP instead of improvising around migration ambiguity.

## Status
- Priority: P0
- Effort: M
- Risk: MED
- Depends on: none
- Category: security
- Planned at: `9a75f02`, 2026-07-12

## Why this matters

Settings can enable encryption before encryption succeeds, leaving plaintext PII present but unreadable through UI. After restart, editor loads blank when passphrase is absent; entering passphrase and saving can overwrite encrypted data with blank profile. Unlock must verify/decrypt before editing, and representation changes must commit safely.

## Current state

- `ProfileEditor.persist` saves settings before profile (`src/options/ProfileEditor.tsx:125-135`).
- `getProfile` returns undefined on missing/wrong session passphrase (`src/shared/storage.ts:31-48`).
- `unlockProfile` only stores passphrase; it does not decrypt (`src/shared/storage.ts:81-83`).
- AES-GCM helpers exist in `src/shared/crypto.ts:50-81`.
- Chrome storage mocks and patterns exist in `tests/integration/cacheSafety.test.ts` and `tests/unit/setup.ts`.

## Commands

`pnpm compile`, targeted new Vitest file, `pnpm test`, and `pnpm verify` must exit 0.

## Scope

In scope: `src/shared/storage.ts`, `src/options/ProfileEditor.tsx`, new `tests/unit/storage.test.ts` or `tests/integration/profileStorage.test.ts`, minimal shared types if required.
Out of scope: cryptographic algorithm/iteration changes, profile schema changes, visual redesign, sync/cloud storage.

## Steps

1. Write failing lifecycle tests: plaintext save; enable encryption with correct passphrase; missing/wrong passphrase; restart then unlock loads original profile; failed enable leaves prior readable state; disabling encryption writes plaintext before changing setting/removing encrypted copy.
2. Introduce an unlock API that verifies passphrase by decrypting current payload and returns profile (or typed failure) before storing session passphrase.
3. Make settings/profile transitions ordered so target representation is written/readable before switching authoritative setting; remove obsolete representation only after success.
4. Change editor to show locked state and load decrypted profile after successful unlock. Saving while locked must be impossible. Wrong passphrase must not mutate storage or editor profile.
5. Preserve QA profile fallback behavior only for QA builds.

## Done criteria

- New tests prove all named transitions and storage-key invariants.
- No path saves blank editor state over a locked encrypted profile.
- `pnpm verify` passes.
- No files outside scope changed.

## STOP conditions

- Existing encrypted payload version cannot be read without schema migration.
- Correct fix requires changing AES-GCM payload format.
- Chrome storage cannot provide needed ordering semantics; report exact limitation.

## Maintenance

Review all future profile migrations as state transitions; never flip authority before destination is durable.
