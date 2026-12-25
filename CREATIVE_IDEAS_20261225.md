# 15 FormPilot experiments, in priority order

The first two experiments now work in local builds.
Visitors can open the installation guide after the demo, and people filling a wizard can review the next step without reopening the extension.
We have tested the interactions with synthetic data.
We have no user evidence yet about installation or completion rates.

**Next decision.** Test the two changes independently before building a third.
If people keep accepting a wrong saved choice, prioritise forgetting that match.
If they miss a wrong first suggestion, try explaining the evidence first.

## How to read the ranking

The order weighs how many people encounter the problem, the value of solving it, effort and the cost of a mistake.
It reflects product judgment.
The impacts and decision thresholds below are hypotheses.
Effort covers design, implementation and fixture tests for one engineer.

Use synthetic tasks in consented usability studies or counters people can inspect locally.
Keep values, labels, page addresses and screenshots out of measurement.
Compare one change at a time against the build without it.
For the extension, count a fill only when the verifier confirms the retained value.
Record wrong answers separately, since a site can keep the wrong answer.
Stop any experiment that writes to a protected field, loses an edit or submits a form.

| Priority | Why this comes first | What would change the order |
| --- | --- | --- |
| 1 | Every demo finisher can use the guide without granting access to a page. | If command-line setup blocks most people, improve distribution before tuning the link. |
| 2 | A new field can appear after one choice, even without leaving the page. | Move it down if people already find the shortcut and finish the next step unaided. |
| 3 | A saved mistake can affect every return visit. | Move it down if host isolation and import cleanup resolve most reported mistakes. |
| 4 | Clear evidence could help reviewers spot a wrong suggestion. | Move it up if reviewers approve plausible mistakes more often than they get stuck on a wizard. |
| 5 | Shorter setup could help first-time users, but requires a new page-to-editor data flow. | Move it up only if people still abandon the compact editor before saving one detail. |

## First five experiments

### 1. Take demo users to the installation guide

- **Problem.** The original demo stopped at Undo, leaving visitors to find the source and instructions themselves.
- **Idea.** After the first successful demo fill, show “Try the Chrome preview” alongside Undo.
  Open a short installation guide with the source build commands, Chrome requirements and the exact folder to load.
- **Expected impact.** More people who finish the demo should reach a working installation.
- **Effort.** 1 to 2 days.
- **Measure.** Randomly assign desktop participants to the original demo or the version with the guide.
  Divide unaided installations within ten minutes by everyone who finished a demo fill in that group, including people who never opened the guide.
- **Critique.** A click on installation instructions can hide failure at the command line.
  Record where each participant stops, from finding the source through opening the extension.

#### Implementation sketch and local result

In [the demo](website/main.js), a successful fill reveals **Try the Chrome preview** beside **Undo fill**.
The link sits outside the form and targets the focusable `#install` summary in [the FAQ](website/index.html).
The guide lists the required software, source, build commands, unpacked folder, site access and first profile step.
The [browser tests](tests/browser/website.spec.ts) check the keyboard path, narrow screens, direct links, reopening, Undo and cancelled runs.
The first available checkbox receives focus and announces the sample value.
A visitor who completes the last field by hand can try another form without registering a demo success.
No tracking was added.
Give both groups the same clean desktop Chrome setup and a synthetic signup task.
Count installation only when the participant opens the unpacked extension and sees **Create profile**.
Report the share who also reach one verified synthetic fill, so an installation that never works stays visible.
Aim for a 20 percentage point increase in unaided installations within ten minutes, with no increase in people loading the wrong folder.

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

#### Implementation sketch and local result

After a fill, [the preview](src/content/overlay/Overlay.tsx) offers **Review this step** and warns before discarding unsaved choices.
The worker checks the original tab, top document and form, then scans again under a fresh request ID without capturing the open panel.
[The comparison](src/background/stepReview.ts) uses a temporary identifier for the live form so another form cannot take its place by reusing an HTML ID.
New questions appear first.
Previously seen questions start unchecked, and page entries stay untouched.
The user must choose **Fill** again.
A full navigation, a new form element or a different frame requires a fresh preview.

[Browser checks](tests/browser/previewLifecycle.spec.ts) cover a wizard, a conditional province field, a manual edit, a vanished form, cancellation and unsaved choices.
[Integration checks](tests/integration/stepReview.test.ts) cover a reused input and a replacement form.
For the study, assign people who finish step one to either the current popup shortcut or the new in-panel action.
Ask them to change country, skip an email field and finish the province field without a hint.
Use the share who finish correctly within one minute as the primary measure.
Keep the action if completion rises by at least 10 percentage points and no skipped or edited answer is overwritten.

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

[The cache reader](src/background/signatureCache.ts) already distinguishes manual corrections from verified suggestions.
Preserve that distinction when creating a preview row.
Carry that flag through the message schema to an expandable control in the preview.
On confirmation, send only the request ID and one field ID.
Each cache entry covers a document and can contain several forms.
Have the worker resolve the form from the active request, hash only its field keys and remove exactly those keys under the existing profile lock.
Delete an empty entry and preserve all other entries.
If the page or profile changes before confirmation, retire the request and make no deletion.
Use the same document and form checks as **Review this step** before replacing the preview.
A local rule may propose the same value again.
Show that it is a fresh suggestion and start the affected rows unchecked.
Test two forms in the same document and an embedded copy on another origin.
Require the forgotten correction to disappear after reload and all other corrections to survive.
Test a failed storage write too.
Keep the previous matches visible and never announce a deletion until storage confirms it.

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
For a remembered choice, say whether the user saved it or FormPilot reused a previously verified fill.
Hide the explanation once the person manually changes the source.
If a rule only has nearby text, never describe it as a field label.
Start with a conflict and a saved choice, then add explanations for straightforward matches only if people use them.
Use fixtures with a swapped company label, a remembered choice and two conflicting hints.
Include correct suggestions as controls and count false alarms as well as missed errors.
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
Pass only recognised key names to the extension editor, never page-supplied labels, document numbers or arbitrary custom fields.
Keep the request in extension session storage, expire it on navigation or cancellation and keep the requested keys out of URLs.
Ask the user to choose what to save, then check that the original document is still open and request a fresh preview.
If it changed, leave the profile saved and ask the user to reopen the target form.
Expire the setup request after five minutes or on the first successful read.
If there are no supported keys, leave the regular **Create profile** action available without opening another tab.
Test a two-field signup, a password-only page and a tab that navigates during setup.
Advance only if the first verified fill is faster than with the current compact editor and people save no extra details.

## What would move the remaining ideas up

Run these small tests before funding engineering time.
Each row identifies the observation that would make the experiment worth doing next.

| Rank | Low-cost test | Reason to move it up |
| --- | --- | --- |
| 6 | Ask people to explain the permission screen using the updated FAQ. | They still think granting access sends their entire profile to a site. |
| 7 | Give keyboard users three deliberate errors among 40 fields. | They miss one with **Next issue** and catch it with a filtered prototype. |
| 8 | Offer a practice task after a visitor completes the web demo. | They can perform the practice task but hesitate to open the real preview unaided. |
| 9 | Ask visitors what happens to passwords and prior entries before showing a challenge. | They predict overwrites or automatic submission despite reading the current copy. |
| 10 | Observe recovery after a deliberate mistake on a disposable local form. | People lose unrelated edits or abandon the task while undoing a fill by hand. |
| 11 | Compare a valid date and phone number against the values accepted by two locales. | People enter a valid but different date or dialling code. |
| 12 | Offer two contact forms with the same heading and different destinations. | The site name alone fails to prevent a wrong first selection. |
| 13 | Ask someone to save a fictional department and reuse it the next day. | They understand the feature but fail at the JSON editor. |
| 14 | Ask people to alternate work and personal tasks using the new primary selectors. | Correct defaults still leave the wrong address paired with a work email. |
| 15 | Ask returning participants which fields they believe the extension filled. | They consistently undervalue verified fills and want a private record. |

## Next experiments

### 6. Explain page access with a working example

- **Problem.** The guide and privacy answer describe site access and local screenshots, but the Chrome permission prompt can still be confusing.
- **Idea.** Extend the guide to show where the content script runs, what starts a scan, what the local model can see and when the website receives a value.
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
  Limit the first version to user-defined labels, explain export visibility and leave sensitive targets blocked.
  Drop the shortcut if people use it to store passwords or one-time codes in a study.

### 14. Pair work and personal details

- **Problem.** A saved work email and a home address can be combined accidentally.
- **Idea.** Let users group existing contacts and addresses under names they choose.
  Switching groups rebuilds the preview and highlights the changed values before filling.
- **Expected impact.** People with multiple addresses should make fewer corrections on repeat visits.
- **Effort.** 5 to 8 days.
- **Measure.** Alternate work and personal forms in a test session and count wrong-group values that survive review.
- **Critique.** Groups introduce another place to manage personal data, and names such as “Work” can conceal a mixed group.
  Compare against the numbered contact choices in the preview and the new primary selectors in Settings.
  First measure how often people with several imported contacts still choose the wrong one.

### 15. Show a local receipt for saved typing

- **Problem.** The benefit of saving a few keystrokes at a time is easy to overlook.
- **Idea.** Offer an optional weekly summary inside the popup with verified fields, characters entered and fields left for manual review.
  Keep only aggregate counts on the device, with a clear reset action.
- **Expected impact.** Repeat users should be better able to judge whether keeping a profile is worth the effort.
- **Effort.** 2 to 4 days.
- **Measure.** In a two-week opt-in study, compare the share of users who return for a verified fill in week two and ask whether the counts matched their experience.
- **Critique.** Counting characters can reward unnecessary fills and overstate the value of the extension.
  Drop the idea if participants prefer a quieter popup or cannot explain what the counts mean.
