# FormPilot reliability pass, 25 December 2026

All work stayed on `swarm/polish-20261225`.
The [15 product experiments](CREATIVE_IDEAS_20261225.md) cover installation, first use, review and repeat use.

## Changes

- The local mapper matched all 24 synthetic cases, including the previous misses for family name and street number.
  It leaves ambiguous choices, conflicting labels and overlong values for review.
- The extension rechecks field identity, visibility, ownership and existing input before writing.
  It handles replaced controls, wizard steps, shadow hosts, frame changes and delayed menus without sending Enter to a combobox.
- The popup distinguishes first use, locked profiles and recovery.
  Keyboard users can review matches, edit a value once, close with Escape and read verified results or partial failures in a live status region.
- Profile import and save validate the data, preserve secondary entries and check for edits from another tab.
  Locking or deleting a profile retires its previews.
  Only trusted extension pages and the background worker can read local storage.
  Content scripts receive the preview and a list of profile field names.
- Local mapping records use hashed field identifiers.
  Old document-specific matches are discarded on extension update.
  A stalled or unavailable on-device model falls back to local rules.

## Verification

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Installed 477 packages with pnpm 10.30.3 and Node 22.23.1. The lockfile did not change. |
| `pnpm verify` | WXT preparation, TypeScript, 187 Vitest tests across 31 files and the production Chrome MV3 build passed. |
| `pnpm test:browser:fixtures` | All 17 muted Chromium tests passed against local fixtures with synthetic data. |
| `pnpm test:browser:production` | One clean-install test passed using the production build, including a keyboard edit, a persisted profile and deletion. |
| `pnpm site:build` | The standalone website built successfully. |
| `git diff --check 3b30530..HEAD` | Passed. |

One encrypted-profile browser assertion timed out during development.
After a focus check and an accessibility text update, the targeted rerun and the full fixture suite passed.
The rendered popup, preview and editor were also inspected locally.
The editor fit a 375-pixel viewport without horizontal scrolling.

## Scope and parked work

Nothing met the two-failure parking rule.
Tests simulated Chrome’s on-device model.
No paid inference, live public forms, publishing or deployment ran.
The existing public-site harness counts attempted fills as passes without requiring retained values, so its historical figures do not measure this revision.
