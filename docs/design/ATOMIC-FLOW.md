# Flow items and groups

Status: core implementation specification. The confirmed decisions below came from the design interview.
Started: 2026-11-26.

## Purpose and delivery order

Make the flow a set of editable items that work for judges, students, and coaches.
Support manual entry, document import (including SpeechDrop), and transcript input.
Finish the core mechanics before implementing live partner sharing.
Design the core for the separate [shared-flow spec](SHARED-FLOWS.md).

The final spec must include state transitions, migration, AI input/output contracts,
keyboard and pointer behavior, accessibility, failure states, and acceptance checks.

## Confirmed decisions

### Items and groups

- Each evidence card and each analytic is its own item.
- Author and date are optional. An analytic must be quick to enter.
- Items can belong to an argument group such as DA1.
- Users can move a single item or an entire group.
- Moving a group up or down moves its aligned entries across all speech columns.
- Such moves do not change the recorded spoken order of any speech.

### One flow and two orders

- With AI enabled, manual notes, imported items, and transcript items share one flow.
- Manual flowing must also work without AI.
- The main flow prioritizes alignment of related cards and responses across speeches.
- Speech review shows the order items were spoken.
- One response can link to several earlier items, including across argument groups.
- Link indicators must stay subtle. Their exact rendering remains open.

### Read status and imports

- Document imports enter the flow immediately as not confirmed read.
- A transcript miss must never delete an imported item.
- A title or citation alone cannot confirm that an item was read.
- Confirmation requires the substance of the argument or evidence to have been spoken.
- Confirmation does not certify that every word of an evidence card was read.
- Unconfirmed and known unread must be distinct states.
- Markers must be small, clear, and unobtrusive. An amber circle is a candidate,
  not an approved final visual design. Do not use large persistent status labels.
- The user raised a possible gentle reminder after the round; its behavior is open.

### Moves and extensions

- Moving a read card to a later speech creates a linked copy and preserves the original.
- Moving an unread card to a later speech moves the original.
- Each speech keeps its own notes for that card.
- Dropping an unconfirmed card into another speech opens a small Move / Extend
  choice beside the drop point. Keep this choice fast and subtle.
- Extensions have a subtle visual indicator. Its exact form remains open.

### AI behavior and user control

- AI must not overwrite user edits or undo user moves.
- Strong transcript matches can attach to existing user items without changing
  the user's words or position. The user must be able to undo a wrong match.
- AI help on user-written items has Auto / Approve / Off modes.
  - Auto permits strong matches automatically.
  - Approve offers the match before applying it.
  - Off leaves user-written items alone while allowing recommendations for missing items.
- The final scope of optional AI enhancements, settings persistence, and default mode
  remains to be specified. Permission to match is not permission to rewrite text.
- New transcript items appear immediately with a subtle AI source marker.
- If a response target is uncertain, keep the response visible and unlinked.
- After the speech, review offers possible targets for the user to choose.
- Corrections are offered after each speech. They must not silently reorder the flow.
- Users can edit or remove transcript-generated items.

### Deletion and Undo

- X removes only the entry in that speech.
- Linked extensions and their speech-specific notes survive.
- Offer Undo for removal.
- Subsequent AI updates must not restore deleted entries.
- How long Undo and removal history last remains open.

### Keyboard entry

- Enter finishes the current item and starts the next item.
- Shift+Enter adds a line within the current item.
- Control+Shift+Enter finishes from any field.
- Author and date stay optional.
- Field layout, Tab behavior, platform shortcuts, composition input, and empty-item
  handling require exact definitions before implementation.

## Saved model and migration

- The round owns a versioned item flow. A sheet is a named tab with ordered argument groups. Each group has ordered rows. Each row can hold entries in several speech columns. A new sheet starts with a group named General. Labels can change without changing IDs.
- A card ID identifies the argument or evidence. An occurrence ID identifies one entry on the flow. An occurrence stores its speech, row, title, citation, notes, source, and read status. An extension shares the card ID and points to the prior occurrence. Its fields start as a copy and can be edited independently. An extension keeps the original source for judging and ballot prompts.
- Response links join occurrence IDs. A response can point to several earlier occurrences. Its first chosen target determines alignment when a link is applied. The canonical occurrence appears once. Cross-applications can show compact linked references elsewhere, as confirmed below. A later move changes placement and keeps the links.
- Each speech keeps the observed order separately. Only transcript offsets and order corrections in Speech review change that record. Layout moves work across all columns. If two speeches share a column, their occurrences remain distinct and show speech labels.
- Old manual cells keep their text and line breaks. Each original line has its original row position. A legacy cell in a shared column keeps an unspecified speech. Judge edits to old AI cells take priority over the generated text underneath. Old AI notes keep all three detail levels. Migration occurs once.
- Round files and backups carry the full model. Round files include a text projection for older builds. A round file gets a new round ID on open. Its flow IDs stay stable within that round. A newer or damaged item model remains in the saved round. The app can show its legacy text and export the original model for recovery.
- Old consumers still accept rounds without the model. Updated prompts and print use a projection of the item flow. They label judge input separately from AI and document input. Unconfirmed and unread documents do not count as spoken.

## Moves, entry and review

- Enter saves an entry and opens the next editor in the same speech and group. Shift+Enter adds a line in multiline fields. Control+Shift+Enter works in every field. Command+Shift+Enter also works on Mac. Native Tab moves from title to optional author, date, and notes. An empty entry makes no change. Composition keystrokes do not submit.
- An item can move to another row, group or sheet. Drag to a row or use the item controls. Each group has up and down controls. A read occurrence can extend to a later speech. A known unread occurrence moves to the selected speech. For an unconfirmed occurrence, show Move and Extend at the destination. A group move to another speech uses the same rules per occurrence. Present all unconfirmed occurrences in one choice.
- Manual read status values are Confirmed read, Read not confirmed, and Not read. An AI match cannot override a manual status. An extension starts unconfirmed. Use small symbols with accessible text for status, source, extension, and link count. Use the same commands for pointer, touch, and keyboard. On phones, open the flow from the existing clock view. Show clock returns to the clock.
- Speech review shows transcript order, then entries with no known spoken position. It offers possible response targets, matches and order corrections. Users can accept or dismiss each correction. Dismissal survives later passes with the same evidence. End-of-speech review never moves a row on its own.
- Removal hides one occurrence and keeps a record so AI cannot restore it. Undo restores only that occurrence or reverses the match. Use the existing local Undo notice. Undo and dismissal block reattachment of the same evidence on later passes. Keep removal records for the life of the local round. Remove neither extensions nor their notes.

## Reconciliation and local operation

- The existing AI capability, live flow switch, consent and provider rules still control requests. Auto, Approve, and Off control attachment to judge entries. Persist this preference on the device. Use Approve by default. Off may suggest adding missing items and does not attach to or duplicate a likely judge entry.
- Request citations, recognized arguments, a transcript excerpt that contains the substance, and possible earlier occurrence IDs where the provider supports them. Require evidence that the argument or warrant was spoken before confirming a match. Use the repetition number to locate a repeated excerpt. When the existing hosted service returns sheets, request the excerpt and IDs as optional metadata in the detail line. Accept old replies as entries. Confirm a read or offer a target only when there is enough evidence. Reject a cite or title alone. A missing observation does not change an item to Not read.
- Import text and Word docs locally when text is available. Detect explicit headings and evidence blocks. Keep ambiguous material and its line breaks together. Extract selectable PDF text on the device with PDF.js. Scanned and locked PDFs can have a file marker. The file remains available in Round. When users reassign a document, move its untouched entries and keep their IDs. Confirmed entries and entries with user changes stay where the judge put them.
- Match by speech, source, substance, and position. The same citation can appear on several distinct cards. An ambiguous match goes to review. Repeated passes add only new observations. A manual move protects against duplicate recreation in the source speech. The model never replaces manual fields or a user-set row.
- Ignore replies from a replaced round or switched format. Ignore results for removed or reassigned docs and rewritten transcripts. A transcript that grew by appending can still receive results for its unchanged prefix. Use local IDs for future sharing. Keep the core usable without a connection. Use current device storage and do not add cloud storage or shared-room logic.

## Acceptance

Test legacy migration, shared columns, local imports, optional citations, keyboard entry and composition, group alignment, linked moves, repeat and stale AI replies, manual protection, review, Undo, round file and backup fidelity, and evaluation and ballot input. Drive the rendered UI at desktop and narrow widths in both themes. Run the commands in `.claude/gates.json` and the two independent reviews in the feature brief.

## Compact flow iteration — 2026-11-29

Status: implemented working iteration. The cross-application choice is confirmed below. Other optional presentation choices use the stated working defaults and remain open to feedback.

### Requested outcome

- Keep every evidence card and analytic distinct. A speech-sized summary is not a usable card.
- Keep collapsed entries small, with a title and optional author and date.
- Distinguish personal notes visually. Use a text or symbol cue as well as color.
- Open detail for an individual entry. Brief, Standard, and Detailed must not force every card to grow.
- Offer Compact and Standard sizes separately from summary detail. Consider readable shorthand titles without losing original text.
- Compare readable fonts at realistic column widths. Give items a light border.
- Make Speeches, Documents, and Flow easy to reach. Keep one unified flow.
- Replace the three detail buttons with one control. Make the same detail control available for an individual entry.
- Support keyboard navigation and clear drag destinations for individual entries, including stacks within one speech.
- Test with at least eight cards in an argument group, several groups, and linked responses. Test the demo as well as ordinary rounds.

### Findings in the current checkout

- The item model and renderer already combine manual, document, and transcript entries.
- The toolbar already has Documents and a Flow options detail selector. The supplied screenshots show an older interface. The live build has not yet been checked.
- The current item renderer displays the whole selected summary and personal notes together. Clicking that text starts editing.
- Item text uses the monospace font. Drag starts from the options button. Arrow keys do not yet navigate between collapsed entries.
- Existing mobile work provides focused speech navigation and related arguments. Preserve this behavior during the iteration.

### Working presentation defaults

1. Collapsed content: title and citation with one personal-note line, or title and citation alone. Recommendation: one note line.
2. Drag into a later opposing speech: start a blank linked response, or offer an action choice. Recommendation: start a linked response. Preserve the original evidence and do not mark the response spoken before entry.
3. Open detail: a desktop side panel and phone sheet, or expansion within the row. Recommendation: a panel or sheet so aligned rows stay still.

### Proposed interaction defaults

These defaults guide this iteration. The implementation and verification notes below record the delivered behavior.

- Compact controls spacing and preview length. It must not make touch targets or text too small.
- Up and Down select the previous or next entry in the current speech. Enter opens details. Escape closes details and returns focus. Use a separate modified shortcut for movement. Never reorder on an ordinary navigation key.
- Show insertion feedback before a drop. Reordering within a speech must preserve response links and recorded spoken order.
- Shorthand is an optional display alias. Keep the full title and source text. Never replace a manual title with an AI abbreviation.
- A global detail choice sets the default for opened items. A per-item choice changes that item's view only.
- Document import enters the unified flow. Any retained AI document action must explain what extra work it performs.

### Implementation progress

- Added a device-level System sans / Monospace choice in Flow options. System sans is the default. This affects entry text and editing fields, not saved content.
- Added Up, Down, Home, and End navigation from entry text within the same speech. Navigation does not change item placement or spoken order. Editing behavior remains unchanged pending the detail-view choice.
- Browser coverage checks keyboard navigation, unchanged saved arguments, font rendering, and preference persistence after reload. The test setup now initializes device settings only when absent, so reload tests exercise saved settings.
- Compact previews, per-entry detail, density, shorthand, direct drag placement, keyboard placement, and source-note attribution are implemented in the current-baseline worktree. Full verification continues as the movement design changes.

### Movement design follow-up — cross-apply confirmed

Connor asked whether a handle duplicates whole-card dragging, and whether the additional action should lead with extension. They identified off-screen destinations, other sheets, and cross-application as reasons to use an action beyond dragging.

The proposed distinction is placement versus reuse:

| Round situation | Intended operation | Effect on the original |
| --- | --- | --- |
| Entries were recorded in the wrong order | Drag locally, or use keyboard placement | Keep the same occurrence and recorded spoken order |
| An entry belongs under Topicality rather than Case | Relocate to another sheet or group | Move the same occurrence; preserve its notes and links |
| A later speech extends the same evidence | Extend to that speech | Keep the original and create the existing linked occurrence with its own notes |
| A later opposing speech answers an earlier card | Start an answer linked to that card | Keep the original; start an empty response |
| An argument also answers something on another sheet | Cross-apply to another target | Keep the original and show a compact linked reference at the destination |

Proposed primary reuse control: a branching-arrow icon with the accessible name and tooltip “Extend or cross-apply.” It opens destination selection. The action button names the resulting operation, such as “Extend to 2AC.” A rare relocation command remains separately named in options. The whole card supports desktop dragging; a touch grip, if retained, only assists dragging and is not another movement operation.

Connor selected “Show a linked reference.” This refines the earlier single-visible-response rule. The argument still has one canonical occurrence, while a destination can show a reference to it. References must not be counted as additional spoken arguments or independent evidence.

The primary branching-arrow action opens one destination panel. Extend selects a later speech on the same side and can select a sheet/group. Cross-apply selects another group/sheet and keeps the source speech. Its submit button names the result. Whole-card desktop dragging and keyboard placement remain available. The desktop menu uses an ellipsis; phones use a grip that also supports dragging. The rare placement command remains in options, with an icon and accessible label.

### Linked-reference contract

- A reference has its own stable ID, destination group and row, and a target occurrence ID. It stores no copied argument text or notes. Its title, citation, and detail come from the target.
- Adding the same source reference to the same group again selects the existing reference. It does not create duplicates.
- Opening a reference shows source details. Editing explicitly navigates to the source sheet and edits that occurrence. Reference removal affects only the reference and offers Undo.
- Removing a source leaves a “Source removed” marker. Undoing source removal restores the live reference. If file removal must erase an untouched imported source, retain an unavailable marker without its text.
- Deleting a destination sheet removes its references with the sheet. Undo restores them. Copying a sheet remaps reference rows and any copied target IDs.
- Round files retain reference IDs and links. Plain-text exports, print, and judging projections label cross-applications as references to the same occurrence. They do not repeat the source warrant or claim another read. AI context includes reference mappings separately from evidence.
- Desktop, phone speech focus, and phone comparison show destination references. Saved read counts and spoken order use canonical occurrences only.

### Verification of this iteration

- Working checkout: `/Volumes/cre-scratch/debate-flow-current`, based on current `origin/main` at `078b554e396262fcdabb10ab71e74c07d16d4841`. The original checkout and its other uncommitted work remain intact.
- `TMPDIR=/Volumes/cre-scratch node --test`: 1,944 passed, 0 failed, 0 skipped. Log: `/Volumes/cre-scratch/flow-compact-final-tests.log`.
- `node check-publish.mjs`: passed. Log: `/Volumes/cre-scratch/flow-compact-final-publish.log`.
- `git diff --check`: passed.
- Clean-context verification-critic and architecture-reviewer: SHIP after fixes and re-review of the confirmed cross-application behavior.
- Browser checks cover phone and desktop in light/dark themes, actual touch and mouse placement, keyboard movement, detail-level isolation, font/density/shorthand settings, reload, source editing through a reference, reference and sheet removal with Undo, and the existing offline/demo paths.
- Baseline and iteration screenshots are under `/Volumes/cre-scratch/flow-compact-views`. The fixtures use invented debate notes. No live provider or personal round was used.
- This iteration preserves current main's document storage behavior, including PDF markers. It does not reintroduce the earlier local PDF extraction implementation described in the historical core notes above.
- No commit, push, or deployment was made.


### Phone and notation refinement — 2026-11-29

The confirmed phone default is read/review. Add opens quick entry; Done/Escape closes it without deleting drafts. See [FLOW-NOTATION.md](FLOW-NOTATION.md) for the implemented manual-based labels and source-icon contract. Edit and Remove are inside options; the title opens details without an extra detail glyph. Native select carets have an inset. These choices supersede the earlier persistent composer and always-visible Edit/Remove presentation. The owner authorized changing tests for these new interaction paths while retaining their original behavior checks.
