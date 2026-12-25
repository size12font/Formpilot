# 15 FormPilot experiments, in priority order

Start with the gap after a successful website demo.
Someone who wants the extension can undo the example or try again, but the demo gives them no route to a working installation.
For existing users, test a second-step preview next.

## How to read the ranking

The order weighs how many people encounter the problem, the value of solving it, effort and the cost of a mistake.
It reflects product judgment.
The impacts and decision thresholds below are hypotheses.
Effort covers design, implementation and fixture tests for one engineer.

Use synthetic tasks in consented usability studies or counters people can inspect locally.
Keep values, labels, page addresses and screenshots out of measurement.
Compare against the current Wave 2 build and count a fill only when the verifier confirms the retained value.
Stop any experiment that writes to a protected field, loses an edit or submits a form.

## First five experiments

### 1. Take demo users to the installation guide

- **Problem.** A visitor who finishes the demo has no direct route to installing FormPilot.
- **Idea.** After the first successful demo fill, show “Try the Chrome preview” alongside Undo.
  Open a short installation guide with the source build commands, Chrome requirements and the exact folder to load.
- **Expected impact.** More people who finish the demo should reach a working installation.
- **Effort.** 1 to 2 days.
- **Measure.** Compare the share of demo finishers who open the unpacked extension unaided within ten minutes.
- **Critique.** A click on installation instructions can hide failure at the command line.
  Test this first because the demo currently has no installation path and a useful change takes only a day or two.

#### Implementation sketch

In `website/main.js`, add a link beside `Undo fill` only when `filledValues.size` is positive.
Keep the link outside the demo form so it cannot submit anything.
Point it at a small installation section in `website/index.html` that lists Chrome 138+, Node 22+, pnpm 10+, the source repository, `pnpm install --frozen-lockfile`, `pnpm build` and **Load unpacked** for `dist/chrome-mv3`.
Test the link with a keyboard, at 320 pixels wide, after Undo and after switching demo forms.
Aim for a 20 percentage point increase in unaided installations within ten minutes.

### 2. Show what changed on the next step

- **Problem.** Address fields often appear after choosing a country, leaving the earlier preview out of date.
- **Idea.** After the first fill, offer “Review this step” in the open preview.
  A user-initiated rescan can group new fields separately and mark values already present.
  Never advance a step automatically.
- **Expected impact.** More people should complete multi-step forms without reopening the extension or repeating a fill.
- **Effort.** 5 to 7 days.
- **Measure.** Compare verified second-step fills per first-step success and check that earlier edits remain untouched.
- **Critique.** A form can change while someone is reviewing it.
  Refreshing automatically could undo a deselection or apply a value meant for the previous step.
  Start with an explicit action after a fill.

#### Implementation sketch

Add **Review this step** beside the verified result in `Overlay.tsx`.
Ask the worker to check the originating tab and document, retire the old request and run `extractAllFrames` with a new request ID.
Compare local fingerprints in memory to mark new rows.
Always rebuild the proposed values, preserve existing page entries and require another Fill click.
If the page changes again or the profile locks, drop the comparison and explain why a fresh preview is needed.
Extend `fixtures/wizard/linear.html` with a conditional province field and a reused input.
Advance if more participants complete step two unaided and no test carries a selection to a different question.

### 3. Let people forget one form

- **Problem.** A person can save the wrong profile field and see it suggested again on the next visit.
- **Idea.** Mark remembered matches in the preview and offer “Forget matches for this form”.
  Remove only the current form’s mappings and show the fresh suggestions before another fill.
- **Expected impact.** People should recover from bad matches without deleting their entire profile.
- **Effort.** 2 to 3 days.
- **Measure.** Check whether participants can correct a stale match in one visit while keeping another form’s saved matches intact.
- **Critique.** Most people will need this rarely.
  Keep it next to a remembered choice and make its scope precise, because one document can contain several unrelated forms.

#### Implementation sketch

In `signatureCache.ts`, expose whether a candidate came from a saved correction.
Carry that flag through the message schema to an expandable control in the preview.
On confirmation, send only the request ID and one field ID.
Have the worker resolve the form from the active request and remove just its hashed field keys under the existing profile lock.
Rebuild the suggestions and show what changed before any further writes.
Test two forms in the same document and an embedded copy on another origin.
Require the forgotten correction to disappear after reload and all other corrections to survive.

### 4. Explain a match in one line

- **Problem.** A contact name, company name and cardholder name can look similar in a long preview.
- **Idea.** Add a keyboard-accessible “Why?” link that shows the strongest evidence for a match or explains why the field stays manual.
  For example, “The label says Company, but the page asks for a first name.”
- **Expected impact.** People should catch more incorrect matches without inspecting every dropdown.
- **Effort.** 3 to 4 days.
- **Measure.** Compare detection of deliberately mismatched labels and total review time on a 20-field fixture.
- **Critique.** A convincing explanation can make a bad match harder to spot.
  Show observable evidence even when sources conflict, and avoid uncalibrated confidence percentages.

#### Implementation sketch

Add a small set of reason codes to `candidateForField` and `entryFromCandidate`, starting with autocomplete, visible label, saved match, disagreement and missing profile data.
Pass the code through `FillPlanEntrySchema` and render a local sentence in a native disclosure beside the field.
For example, “The visible label and the browser’s email hint agree.”
Avoid storing the reason or requesting a second model response.
Use fixtures with a swapped company label, a remembered choice and two conflicting hints.
Advance if more participants identify wrong matches and median review time rises by less than 10%.

### 5. Start with just the fields on this page

- **Problem.** Even the compact editor makes someone on a two-field signup decide which details the site needs.
- **Idea.** Offer a short setup in the extension that asks only for recognised, missing details on the current form.
  Save only the details the person chooses, then rescan the original tab and show a fresh preview.
- **Expected impact.** More new users should verify their first fill before leaving the form.
- **Effort.** 4 to 6 days.
- **Measure.** Compare median time from an empty profile to one verified field and the percentage of people who finish during the same session.
- **Critique.** The shorter editor already puts name and email first.
  This must save time beyond that improvement, and a page must never decide which private details a person is asked to save.

#### Implementation sketch

In the empty popup, offer **Set up for this form** alongside the full editor.
After an explicit click, run local matching against a fixed list of common name and contact keys without a profile, screenshot or model.
Pass only recognised key names to the extension editor, never page-supplied labels, documents or arbitrary custom fields.
Ask the user to choose what to save, then check that the original document is still open and request a fresh preview.
If it changed, leave the profile saved and ask the user to reopen the target form.
Test a two-field signup, a password-only page and a tab that navigates during setup.
Advance only if the first verified fill is faster than with the current compact editor and people save no extra details.

## Next experiments

### 6. Explain page access with a working example

- **Problem.** Broad host access can surprise someone expecting a local utility.
- **Idea.** Add an installation step showing where the content script runs, what starts a scan, what the local model can see and when the website receives a value.
  Let people expand a fictional embedded form to see its separate origin.
- **Expected impact.** Fewer people should abandon installation because they misunderstand the permission prompt.
- **Effort.** 2 days.
- **Measure.** Record completion of the permission step and ask participants to explain what changes when they click Fill.
- **Critique.** A static explanation can drift from the actual permissions or suggest that the browser enforces limits that FormPilot implements itself.
  Review the copy whenever the manifest or screenshot policy changes.

### 7. Review only the exceptions

- **Problem.** Reviewers who want to compare several unresolved fields still have to move between them one at a time.
- **Idea.** Add an “Attention needed” filter with a count and keyboard navigation between flagged rows.
  Keep the total number of proposed writes visible and return to the full selected list before confirming.
- **Expected impact.** Reviewers should resolve more exceptions without losing sight of the full fill.
- **Effort.** 2 to 4 days.
- **Measure.** Time how long it takes to locate three exceptions among 40 fields and count unreviewed writes.
- **Critique.** Wave 2 already lets people jump to the next issue without hiding checked rows.
  A filter earns its space only if it beats that shortcut and people can still identify every value that will be written.

### 8. Offer a private practice run

- **Problem.** New users may be unwilling to test a real extension on a real application.
- **Idea.** Bundle an offline practice form that uses the actual preview and verifier with a temporary fictional profile.
  Show how to deselect one field and close the preview, then discard the practice data.
- **Expected impact.** More people should learn the controls before entering personal details.
- **Effort.** 3 to 5 days.
- **Measure.** Ask participants to fill exactly two of three fields on a second task without help, then check that practice data never appears in their saved profile.
- **Critique.** A second demo costs maintenance and may create false confidence if it follows a different code path.
  Use it only if people who understand the website demo still hesitate at their first live preview.

### 9. Let visitors try to break the demo

- **Problem.** A perfect example says little about what happens to a password or a half-completed form.
- **Idea.** Add a challenge with a fictional password, a prefilled address, a consent box and a text field that changes just before filling.
  Let visitors predict which fields will change, then show the outcome beside each one.
- **Expected impact.** People should understand the safety limits before granting page access.
- **Effort.** 2 to 3 days.
- **Measure.** Compare correct predictions on a second, unfamiliar form and track how many people continue to installation.
- **Critique.** A challenge can make a simple tool look dangerous, especially when it mentions passwords.
  Offer it after the first successful fill and keep the password example fictional and read-only.

### 10. Undo only what FormPilot changed

- **Problem.** The website demo has Undo, but a mistaken fill in the extension requires manual cleanup.
- **Idea.** Offer one undo action while the preview is open.
  Start with plain text inputs that were empty, still belong to the same document and have not received another edit since verification.
  Skip changed or unsupported controls and show how many were restored.
- **Expected impact.** First-time users should feel more comfortable trying Fill and spend less time recovering from mistakes.
- **Effort.** 5 to 8 days.
- **Measure.** Compare recovery time after a deliberate wrong choice and require zero lost edits across replacement and delayed-update fixtures.
- **Critique.** Undo cannot recall data a page has read or reverse its side effects.
  The risk of erasing a subsequent edit puts this behind prevention and review, even if participants ask for it.

## Lower priorities

### 11. Preview international formatting

- **Problem.** A valid phone number or date can fail when another country expects a different presentation.
- **Idea.** Show the requested format alongside the proposed value and offer valid local alternatives, such as national digits or an international number.
  Disable ambiguous date formats until the user chooses an order.
- **Expected impact.** Fewer users should have to retype rejected phone numbers and dates.
- **Effort.** 4 to 6 days.
- **Measure.** Compare first-attempt browser validity and correct date interpretation across a multilingual fixture set.
- **Critique.** A date or phone number can pass browser validation and still refer to the wrong day or country.
  Only offer reversible transformations and use a known expected value in every test.

### 12. Point to the exact form

- **Problem.** A page may have several forms with similar names, including one inside an embedded frame.
- **Idea.** When the form picker opens, outline each candidate on the page and show a small numbered marker matching the picker.
  Let keyboard users move the marker without changing any values.
- **Expected impact.** Fewer fills should go to a newsletter or secondary contact form.
- **Effort.** 4 to 6 days.
- **Measure.** Compare first-choice accuracy on a fixture with duplicate titles, a shadow root and two frame origins.
- **Critique.** Markers can cover the form, especially in a small dialog, and can go stale when embedded content moves.
  Test highlighting only the selected candidate before building a numbered overlay for every form.

### 13. Turn a repeated correction into a named field

- **Problem.** People who repeatedly supply a department or membership reference have to edit raw JSON to save it.
- **Idea.** Add a small custom-field editor with a label, value and preview of the proposed match.
  Only offer it for eligible fields and require an explicit save in Settings.
- **Expected impact.** More users should benefit from custom fields on their second visit.
- **Effort.** 3 to 5 days.
- **Measure.** Compare successful custom-field creation without help and verified reuse on a fresh page load.
- **Critique.** A convenient editor can encourage saving secrets in ordinary fields.
  Limit the first version to user-defined labels, explain export visibility, and leave sensitive targets blocked.

### 14. Pair work and personal details

- **Problem.** A saved work email and a home address can be combined accidentally.
- **Idea.** Let users group existing contacts and addresses under names they choose.
  Switching groups rebuilds the preview and highlights the changed values before filling.
- **Expected impact.** People with multiple addresses should make fewer corrections on repeat visits.
- **Effort.** 5 to 8 days.
- **Measure.** Alternate work and personal forms in a test session and count wrong-group values that survive review.
- **Critique.** Groups introduce another place to manage personal data, and names such as “Work” can conceal a mixed group.
  First measure how often people who have several imported contacts choose the wrong one.

### 15. Show a local receipt for saved typing

- **Problem.** The benefit of saving a few keystrokes at a time is easy to overlook.
- **Idea.** Offer an optional weekly summary inside the popup with verified fields, characters entered and fields left for manual review.
  Keep only aggregate counts on the device, with a clear reset action.
- **Expected impact.** Repeat users should be better able to judge whether keeping a profile is worth the effort.
- **Effort.** 2 to 4 days.
- **Measure.** In a two-week opt-in study, compare the share of users who return for a verified fill in week two and ask whether the counts matched their experience.
- **Critique.** Counting characters can reward unnecessary fills and overstate the value of the extension.
  Drop the idea if participants prefer a quieter popup or cannot explain what the counts mean.
