# 15 ways to improve FormPilot

Start with ideas 1, 4 and 7.
They address three moments when people can lose confidence in FormPilot, from finishing the website demo to committing a change on a real form.

The impact estimates are hypotheses.
Effort covers design, implementation and fixture tests for one engineer.
Measure with synthetic tasks in consented usability studies or counters people can inspect locally.
Keep field values, labels, page addresses and screenshots out of measurement.
Count a successful fill only when the value survives verification.
A protected write or an unintended submission stops the experiment.

## Getting from the demo to a first fill

### 1. Give the demo an exit

**Problem.** The website takes visitors back to the demo even after they have completed it.
**Idea.** After the first successful demo fill, show “Try the Chrome preview” alongside Undo.
Open a short installation guide with the source build commands, Chrome requirements and the exact folder to load.
**Expected impact.** More people who finish the demo should reach a working installation.
**Effort.** 1 to 2 days.
**Measure.** Compare the share of demo finishers who open the unpacked extension unaided within ten minutes.

### 2. Let visitors try to break the demo

**Problem.** A perfect example says little about what happens to a password or a half-completed form.
**Idea.** Add a challenge with a fictional password, a prefilled address, a consent box and a text field that changes just before filling.
Let visitors predict which fields will change, then show the outcome beside each one.
**Expected impact.** People should understand the safety limits before granting page access.
**Effort.** 2 to 3 days.
**Measure.** Compare correct predictions on a second, unfamiliar form and track how many people continue to installation.

### 3. Explain page access with a working example

**Problem.** Broad host access can surprise someone expecting a local utility.
**Idea.** Add an installation step showing where the content script runs, what starts a scan, what the local model can see and when the website receives a value.
Let people expand a fictional embedded form to see its separate origin.
**Expected impact.** Fewer people should abandon installation because they misunderstand the permission prompt.
**Effort.** 2 days.
**Measure.** Record completion of the permission step and ask participants to explain what changes when they click Fill.

### 4. Start with just the fields on this page

**Problem.** Someone who opens a two-field signup form meets a profile editor with several sections.
**Idea.** Offer a short setup in the extension that asks only for recognised, missing details on the current form.
Save only the details the person chooses, then rescan the original tab and show a fresh preview.
**Expected impact.** More new users should verify their first fill before leaving the form.
**Effort.** 4 to 6 days.
**Measure.** Compare median time from an empty profile to one verified field and the percentage of people who finish during the same session.

### 5. Offer a private practice run

**Problem.** New users may be unwilling to test a real extension on a real application.
**Idea.** Bundle an offline practice form that uses the actual preview and verifier with a temporary fictional profile.
Show how to deselect one field and close the preview, then discard the practice data.
**Expected impact.** More people should learn the controls before entering personal details.
**Effort.** 3 to 5 days.
**Measure.** Ask participants to fill exactly two of three fields on a second task without help, then check that practice data never appears in their saved profile.

## Making each fill easier to review

### 6. Explain a match in one line

**Problem.** A contact name, company name and cardholder name can look similar in a long preview.
**Idea.** Add a keyboard-accessible “Why?” link that shows the strongest evidence for a match or explains why the field stays manual.
For example, “The label says Company, but the page asks for a first name.”
**Expected impact.** People should catch more incorrect matches without inspecting every dropdown.
**Effort.** 3 to 4 days.
**Measure.** Compare detection of deliberately mismatched labels and total review time on a 20-field fixture.

### 7. Undo only what FormPilot changed

**Problem.** The website demo has Undo, but a mistaken fill in the extension requires manual cleanup.
**Idea.** Offer one undo action while the preview is open.
Clear only previously empty fields that still belong to the same document and contain exactly the verified value.
Skip changed or unsupported controls and show how many were restored.
**Expected impact.** First-time users should feel more comfortable trying Fill and spend less time recovering from mistakes.
**Effort.** 5 to 8 days.
**Measure.** Compare recovery time after a deliberate wrong choice and require zero lost edits across replacement and delayed-update fixtures.

### 8. Review only the exceptions

**Problem.** People can miss one unresolved option while scrolling through dozens of ready fields.
**Idea.** Add an “Attention needed” filter with a count and keyboard navigation between flagged rows.
Keep the total number of proposed writes visible and return to the full selected list before confirming.
**Expected impact.** Reviewers should resolve more exceptions without losing sight of the full fill.
**Effort.** 2 to 4 days.
**Measure.** Time how long it takes to locate three exceptions among 40 fields and count unreviewed writes.

### 9. Point to the exact form

**Problem.** A page may have several forms with similar names, including one inside an embedded frame.
**Idea.** When the form picker opens, outline each candidate on the page and show a small numbered marker matching the picker.
Let keyboard users move the marker without changing any values.
**Expected impact.** Fewer fills should go to a newsletter or secondary contact form.
**Effort.** 4 to 6 days.
**Measure.** Compare first-choice accuracy on a fixture with duplicate titles, a shadow root and two frame origins.

### 10. Show what changed on the next step

**Problem.** Address fields often appear after choosing a country, leaving the earlier preview out of date.
**Idea.** While the preview is open, show a “Review new fields” action when the visible form changes.
A user-initiated rescan can group new fields separately and mark values already present.
Never advance a step automatically.
**Expected impact.** More people should complete multi-step forms without reopening the extension or repeating a fill.
**Effort.** 5 to 7 days.
**Measure.** Compare verified second-step fills per first-step success and check that earlier edits remain untouched.

## Making the second visit worthwhile

### 11. Pair work and personal details

**Problem.** A saved work email and a home address can be combined accidentally.
**Idea.** Let users group existing contacts and addresses under names they choose.
Switching groups rebuilds the preview and highlights the changed values before filling.
**Expected impact.** People with multiple addresses should make fewer corrections on repeat visits.
**Effort.** 5 to 8 days.
**Measure.** Alternate work and personal forms in a test session and count wrong-group values that survive review.

### 12. Preview international formatting

**Problem.** A valid phone number or date can fail when another country expects a different presentation.
**Idea.** Show the requested format alongside the proposed value and offer valid local alternatives, such as national digits or an international number.
Disable ambiguous date formats until the user chooses an order.
**Expected impact.** Fewer users should have to retype rejected phone numbers and dates.
**Effort.** 4 to 6 days.
**Measure.** Compare first-attempt browser validity and correct date interpretation across a multilingual fixture set.

### 13. Turn a repeated correction into a named field

**Problem.** People who repeatedly supply a department or membership reference have to edit raw JSON to save it.
**Idea.** Add a small custom-field editor with a label, value and preview of the proposed match.
Only offer it for eligible fields and require an explicit save in Settings.
**Expected impact.** More users should benefit from custom fields on their second visit.
**Effort.** 3 to 5 days.
**Measure.** Compare successful custom-field creation without help and verified reuse on a fresh page load.

### 14. Let people forget one form

**Problem.** A saved correction can become obsolete when a website changes what a field means.
**Idea.** Mark remembered matches in the preview and offer “Forget matches for this form”.
Remove only the current form’s mappings and show the fresh suggestions before another fill.
**Expected impact.** People should recover from bad matches without deleting their entire profile.
**Effort.** 2 to 3 days.
**Measure.** Check whether participants can correct a stale match in one visit while keeping another form’s saved matches intact.

### 15. Show a local receipt for saved typing

**Problem.** The benefit of saving a few keystrokes at a time is easy to overlook.
**Idea.** Offer an optional weekly summary inside the popup with verified fields, characters entered and fields left for manual review.
Keep only aggregate counts on the device, with a clear reset action.
**Expected impact.** Repeat users should be better able to judge whether keeping a profile is worth the effort.
**Effort.** 2 to 4 days.
**Measure.** In a two-week opt-in study, compare the share of users who return for a verified fill in week two and ask whether the counts matched their experience.
