# Tabula Debate: the keyboard workflow

Status: first cut built on 2026-11-30. The owner approved decisions D1–D3 (section 7) on 2026-11-30.

This file is the plan and the reference for keyboard use in Tabula Debate. The spec rules in `SPEC.md` 4.1, 5.4 and 5.5 still apply. The code is in `keys.js` (the key lists), `core/keys.js` (the shared rules), `js/core.js` (the page key handler) and `js/flow-items.js` (the flow cursor).

## 1. Goal

A judge, a debater or a coach can run a whole fast round from the keyboard:

- flow every speech,
- answer arguments line by line,
- add, edit, extend and remove entries,
- move between sheets and speeches,
- run the speech clock and the prep clocks,
- go to the ballot and back.

The mouse stays fully usable. Every key has a visible button or a palette row.

## 2. How we chose the design

We compared three complete designs:

1. **Spreadsheet.** Arrow keys move a cell cursor. Enter edits. Modifier chords work at round level.
2. **Go-to sequences.** Letters and "G then X" pairs, as in Linear and GitHub.
3. **Two modes.** A typing mode and a move mode, as in vim and Workflowy.

Judges scored each design on six points: speed in a fast round, ease of learning, ease of finding the keys, safety from OS, browser and screen-reader conflicts, fit with the code, and carry-over to Tabula Speech Events. The spreadsheet design won (41 of 60 points). The first cut is that design, with good parts from the other two:

- From the two-mode design: Space still runs the clock when the cursor is in the grid. Esc keeps the draft.
- From the go-to design: the speech key only changes the view and never pauses the clock. Every key also has a palette row or a menu row.

Letters and "G then X" sequences wait for later (section 8). They need a single-key switch label change, and they clash with screen-reader browse mode.

## 3. The naming rules

These rules make the keys easy to guess. Learn the rules, not the list.

1. **Plain keys act on what has focus.** Arrows move the cursor. Enter (or F2) writes. Delete removes. Esc goes back one step. Shift+F10 opens the options.
2. **Shift + → carries the entry forward.** It extends the entry into the next speech of the same side, as Shift extends a selection in a spreadsheet.
3. **⌘ / Ctrl + Shift is the round layer.** It is one picture of the screen:
   - ← and → walk the sheet tabs, which run across the screen.
   - ↑ and ↓ walk the speeches, which run down the speeches pane.
   - `,` and `.` are the prep clocks. With Shift they show `<` and `>`. Left is Aff (Pro), right is Neg (Con), as on the flow.
   - Enter jumps between Flow and the Decide pages.
4. **⌘ / Ctrl + one key works everywhere, also while typing.** For example ⌘↵ (clock), ⌘K (palette), ⌘\ (speeches pane), ⌘P (print).
5. **The ⌘⇧ arrow keys do not work while you type,** because there they select text. ⌘⇧Enter, ⌘⇧, and ⌘⇧. do work while you type, because they have no text job.
6. **No new single-character key.** So nothing new breaks screen-reader browse mode, and the single-key switch and its label stay the same.

On Windows and ChromeOS, ⌘ is Ctrl.

## 4. The keys in the first cut

### 4.1 Round layer (the page key handler, `keys.js` REGISTRY)

| Key (Mac) | Key (Windows, ChromeOS) | Where | While typing | What it does |
|---|---|---|---|---|
| ⌘⇧→ | Ctrl+Shift+Right | Flow | No | Next sheet. Past the last sheet it goes to "+ Sheet", so Enter adds a sheet. |
| ⌘⇧← | Ctrl+Shift+Left | Flow | No | Previous sheet. It stops at the first sheet. |
| ⌘⇧↓ | Ctrl+Shift+Down | Flow | No | Show the next speech. The clock does not stop. |
| ⌘⇧↑ | Ctrl+Shift+Up | Flow | No | Show the previous speech. |
| ⌘⇧, | Ctrl+Shift+, | Flow | Yes | Start or stop Aff prep (Pro in PF). |
| ⌘⇧. | Ctrl+Shift+. | Flow | Yes | Start or stop Neg prep (Con in PF). |
| ⌘⇧Enter | Ctrl+Shift+Enter | All pages | Yes | Go between Flow and the Decide page used last (the Ballot the first time). On the Ballot it goes to the field used last, else to the first missing field. For a winner or a rank it goes to the box or the row around it, so an arrow key changes nothing. Back on Flow it goes to the flow cursor. |
| Enter | Enter | Flow, nothing focused | No | Go into the flow. |

The keys from before stay the same: Space and ⌘↵ (clock), [ and ⌘\ (speeches pane), ] (insights), \ (focus mode), ? (shortcut sheet), ⌘K (palette), ⌘P (print on the Ballot), Esc (close the top layer).

### 4.2 Flow grid (the flow cursor, `keys.js` GRID_KEYS, run in `js/flow-items.js`)

| Key | What it does |
|---|---|
| ↑ ↓ | Move up or down the column: the cards in a cell, then row by row, across argument groups. The "+ Entry" row is the top of each group. |
| ← → | Move along the row to the same row in the next or previous column. |
| Home / End | First or last stop in the column. |
| Enter on an empty cell | Write in that row. If the cell is next to an entry of the other side, the new entry answers it. |
| Enter on a card | Open the details (as a click does). |
| F2 | Edit the card, with the caret at the end. On an empty cell it is the same as Enter. |
| Shift+→ | Extend the card into the next speech of its side, in the same row. The cursor follows the copy. |
| Delete or Backspace | Remove the card. The toast has Undo. The cursor goes to the next card down, else up, else "+ Entry". |
| Shift+F10 or the menu key | Open the card's options row. Esc closes it. |
| Alt+↑ / Alt+↓ | Move the card up or down (kept from before). |
| Space | Start or pause the clock (D2). |

### 4.3 In the entry box

| Key | What it does |
|---|---|
| Enter | Save. A box opened from "+ Entry" opens the next box in the same speech. A box opened from a cell goes down one row: if that cell answers an entry on its left, its box opens at once. Enter on an empty box in a cell skips that row. |
| Shift+Enter | New line. |
| Tab / Shift+Tab | Next or previous field (never captured). |
| Esc | Close the box and keep the draft (D3). The same box opens with the draft again. The Cancel button still throws the draft away. |
| ⌘↵ | Start or pause the clock (the box does not save). |
| ⌘⇧Enter | Jump to the ballot (the box does not save; it stays open for when you come back). |

## 5. Focus model

- **Stops.** The cursor stops on each card's text button, on each empty cell in a shown row, and on each group's "+ Entry" buttons. Each stop carries `data-key-grid`.
- **Tab order.** Cards and "+ Entry" buttons stay in the Tab order, as before. Empty cells are reached with the arrows only (`tabindex="-1"`).
- **Memory.** The page remembers the last stop on each sheet (not saved in the round). Enter with nothing focused, a sheet chord and the jump back from the ballot go to that stop.
- **Redraws.** When an AI pass or a document redraws the grid, the cursor stays on its stop.
- **Space and ?** work on a stop. The page key handler treats a stop as "grid" focus, not as a button.
- **Phone layout** (under 820 px) keeps its own composer. The grid keys apply to the desktop grid only. Enter with nothing focused goes to the phone composer.

## 6. Workflows, step by step

- **Flow the 1AC.** ⌘↵ (start) → Enter (cursor on "+ Entry") → Enter → type the tag → Enter → type → Enter … → Esc.
- **Answer the 1AC in the 1NC, line by line.** ⌘⇧↓ (show the 1NC) → ⌘↵ → ↓ to "Adv 1" → → (the empty 1NC cell) → Enter → type → Enter (saved and linked; the box for "Adv 2" opens) → type → Enter …
- **Add an off-case sheet.** Esc → ⌘⇧→ until "+ Sheet" → Enter → type the name → Enter → Enter (cursor on "+ Entry") → type …
- **Extend into the block.** Arrows to the card → Shift+→.
- **Prep while typing.** ⌘⇧. (Neg prep starts) … ⌘⇧. (it stops).
- **Ballot and back.** ⌘⇧Enter (focus on the winner, or the next missing field) → … → ⌘⇧Enter (back to the flow cursor) → ⌘⇧Enter (back to the same ballot field) → ⌘P.

## 7. Owner decisions (approved 2026-11-30)

The owner's answer, verbatim: "Yes, keep all three". The fallbacks stay here in case one is undone later.

- **D1. Sheet keys.** ⌘⇧← and ⌘⇧→ change sheets. This changes the SPEC 4.1 rule "[A] next and previous sheet have no key". The keys avoid both reasons in that rule (Ctrl+PageUp/PageDown and Ctrl+Alt). Fallback: remove the two rows; the palette stays.
- **D2. Space on the cursor.** Space runs the clock while the flow cursor has focus. The spec said "only with nothing focused". Without this, a keyboard judge loses Space as soon as they enter the grid. Fallback: drop the grid focus kind; ⌘↵ stays.
- **D3. Esc keeps the draft.** Before, Esc threw the text away with no question, which can lose work in a fast round. Fallback: clear the draft on Esc again, and keep only the focus fix.

## 8. Later (not in this cut)

- "G then X" go-to pairs (G F, G B, G 1–9 for sheet N). They need a sequence engine in `core/keys.js` with a pending state and a hint chip.
- Letter verbs on the cursor (R respond, X extend, N new, S read status, L label). They need the single-key switch label to change.
- A full ARIA grid (`role="grid"`, rows, roving tabindex) and a screen-reader hand test with NVDA, JAWS and VoiceOver.
- Type-to-start on an empty cell.
- Keys for a new argument group, rename and delete group.
- Ballot keys: ↑ ↓ change points by 0.1; a "next missing field" key.
- Arrow keys inside the details, label and link pickers.
- A mark on cells and buttons that hold a kept draft.
- Moving cards across groups from the keyboard.
- An Undo key (spec 4.1 keeps none).
- Code tidy-up from review: move the cursor code (stops, moves, memory) out of `js/flow-items.js` into its own `js/flow-cursor.js`; drive the grid key handler from `GRID_KEYS` so the sheet and the handler cannot drift; one shared sheet-step helper for the palette (wraps) and the key (stops).
- A browser test for the recording notice: Space from the cursor opens it, and focus must come back to the cursor after it closes.

## 9. Tabula Speech Events carry-over

These ship free with this change, because they are in the shared `core/keys.js`: Shift chords, physical Comma and Period keys, the grid focus kind and local rows.

Next, in this order:

1. Fix the WCAG 2.1.4 gap: pass the single-key switch into the Events key handler.
2. ⌘↵ / Ctrl+↵ starts or pauses the timer while typing a comment.
3. `?` opens a shortcut sheet.
4. ⌘⇧Enter jumps between the room and the scoring stage (Rank or Review), with focus on the current speaker's comment box.
5. ⌘⇧↑ / ⌘⇧↓ for the previous or next speaker.
6. A row cursor in Rank and Rate, with the grid focus kind.

Keep in Events: digits 1–8 pick a speaker, Alt+↑/↓ reorders, and the Esc stack. Do not carry over the sheet keys, Shift+→ extend and answering by position.

## 10. Risks and what to check by hand

- **Platform keys we could not test here.** ⌘/Ctrl+Shift+arrows outside text boxes, ⌘/Ctrl+Shift+, and . and ⌘/Ctrl+Shift+Enter on Safari, Firefox, Windows and ChromeOS. ChromeOS is the most likely to own one.
- **iPad with a keyboard.** Check that ⌘⇧ chords reach the page.
- **Screen readers.** The cursor uses plain buttons and focusable cells, not a full ARIA grid yet. Check NVDA and VoiceOver.
- **Behaviour changes.** Space on a card runs the clock (D2). Esc in the entry box keeps the draft (D3). ↑ ↓ now walk the whole column, not one speech.

## 11. Tests

- `keyboard-workflow.test.mjs`: the shared rules (Shift chords, Comma and Period, key names, the grid focus kind, local rows), every new key in every place and focus state, no clash, no reserved key, no new single key, the sheet and palette rows, and static checks of the page code.
- `flow-keys.browser-test.mjs`: the whole workflow in a real browser, in light and dark mode.
- Two old tests in `keys.test.js` changed, with the old lines kept as comments: the list of known actions, and the test event builder (it now sets Shift and the key code).
