# FormPilot reliability pass, 25 December 2026

All work stayed on `swarm/polish-20261225`.
The [15 product experiments](CREATIVE_IDEAS_20261225.md) cover installation, first use, review and repeat use.

## Wave 1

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

### Verification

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

### Scope and parked work

Nothing met the two-failure parking rule.
Tests simulated Chrome’s on-device model.
No paid inference, live public forms, publishing or deployment ran.
Wave 1 identified a public-site harness that counted attempted fills as passes without checking retained values.

## Wave 2

Reviewed the 55 files changed between the branch base `3b30530` and Wave 1 tip `ec951be`.
The most consequential findings were hidden frames receiving suggestions, one-time choices becoming saved matches and stale tabs being able to delete newer profile data.

- The mapper now checks model suggestions against conflicting labels, requires explicit document cues and declines incomplete phone splits and contradictory options.
  Unusual phone groupings remain manual.
- The preview handles native dialogs, changing wizard labels, delayed menus and frame hosts that disappear during a fill.
  **Next issue** moves keyboard focus to unresolved fields.
  Blank and overlong edits block filling until corrected or unchecked.
- The editor puts name and email first, shows secondary records and flags invalid imported dates.
  Locking and deletion invalidate queued edits.
  A changed dropdown choice stays temporary unless the user saves it.
- Public QA now checks each retained result and keeps new reports separate from historical evidence.
  The [15 experiments](CREATIVE_IDEAS_20261225.md) are ranked and critiqued, with implementation sketches for the top five.

### Final checks

| Command | Result |
| --- | --- |
| `pnpm verify` | WXT preparation, TypeScript, 253 Vitest tests in 32 files and the production Chrome MV3 build passed. |
| `pnpm test:browser:fixtures` | All 23 muted Chromium tests passed on local forms, including a 320-pixel keyboard review. |
| `pnpm test:browser:production` | Both muted Chromium tests passed with fresh profiles, including setup at 375 pixels, an edit, import, date correction and stale deletion. |
| `pnpm site:build` | Passed. A local Chromium check confirmed the title, description, Open Graph title, one main heading, no horizontal overflow and six-field fill and Undo at 375 and 1360 pixels. |
| `node scripts/capture-readme-screenshots.mjs` | Regenerated and inspected both README screenshots using the QA build and the local fixture server. |
| `git diff --check 3b30530..HEAD` | Passed. |

Wave 2 reused the installed dependencies and ended with a production build.
No item met the two-failure parking rule.
The model tests used mocks.
The public QA verdict logic was tested locally, and no live sites, paid inference, publishing or deployment ran.
