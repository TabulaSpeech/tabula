# UI/UX decisions (owner, 2026-11-19)

Answers to the grill-me questions in `UX-RESEARCH.md` §6. The spec and the build follow these.

| # | Topic | Decision |
|---|---|---|
| Q14 | Order of work | **Round safety first** (clock survives refresh, view-only look-back, Space rule, toasts above the drawer, 7 columns at 1366 px), then copy and dialogs, then the new look and tokens. |
| Q1 | Flow layout | **Only the flow grid is a raised card.** Side panes sit flat on the page color. |
| Q4 | 7 columns at 1366 px | **Left pane hidden by default below 1440 px**; columns shrink to about 96 px; one key or click opens the pane. |
| Q2 | Grid text size | **13–14 px** in the flow grid and dense panes. Forms and reading text use 16 px (default D3). |
| Q5 | Clicking an earlier speech while the clock runs | **View only.** The clock and recording keep going. Label: "Viewing 1NC · 2AC running". |
| Q6 | Space key | **Space starts/pauses the clock only on Flow, when nothing is focused.** **Cmd+Enter / Ctrl+Enter** works everywhere on Flow, also while typing. |
| Q7 | Transcript | **Drawer only** (from the round bar). Removed from the left pane. |
| Q8 | Insights pane with no AI | **Folds to a thin edge** with one quiet "Connect AI" button; under 1180 px, a compact card with the reason "Live insights need AI." (CHANGED 2026-11-20, owner request. Old text: "with one 'Connect AI' link.") |
| Q9 | AI ballot features | **One "Draft with AI" panel inside the Ballot.** Decision draft is no longer its own tab. |
| Q10 | Speaker points range | **A setting in Round setup**, default 25–30. |
| Q11 | First-time screen | **A lighter welcome screen, for free (bring-your-own-key) users only.** Paid-plan users skip it: hosted AI with credits just works, with no keys or model choices. All welcome copy, including the skip page, becomes short, clean and plain. |
| Q12 | Top-nav name for saved ballots | **"History".** "Debate library" stays under ?. (CHANGED 2026-11-20, see "Nav rename (2026-11-20)" below. Old decision: "Ballots".) |
| Q13 | Command palette | **Yes, Cmd+K**, listed under ? as "Search and commands". |
| Q15 | Expert / Plain switch | **Moves to Settings and Round setup.** Out of the top bar. |
| Q3 | Theme | **Light / Dark / System choice in Settings**, System by default. |
| Q17 | Phone layout | **Yes for clock, prep and ballot.** The flow grid stays tablet and laptop only. |
| Q18 | Smallest supported device | **1366×768 and iPad landscape.** |
| Q19 | Recording consent | **A plain notice before the first recording, a visible "Recording" strip while the mic is on**, and audio deleted after transcription (already true since B1). |
| Q20 | After the ballot | **Print / PDF first, then "Copy for the tournament ballot".** |
| Q16 | How we measure success | **Time for a first-time judge to start a round, plus a test round with 5 volunteer judges and a short survey.** |

## Defaults to apply unless the owner objects (§6.0)

- **D1.** API keys are not remembered by default ("Remember on this device" box, off). Note: today the default is on.
- **D2.** No paid AI call runs by itself: auto Live Eval and auto ballot fill start off.
- **D3.** Forms and reading text use 16 px.

## Already decided elsewhere

- Everything help-related sits under the ? menu (tours, Debate library, About, and now "Search and commands").
- Hover tips: small and calm; about 0.5 s for help bubbles, 1 s for sheet-tab names.
- No model or company is favored in copy.
- Short sheet tabs (T, DA, CP, K) with full names on long hover. 4×3 speech grid. Flow first in the nav.

## Spec answers (2026-11-20)

See `SPEC.md` §7 for the 12 spec answers (round bar off Flow, old defaults off once, key kept per tab, Live AI flow off, Record focused first, mono grid, 16 px grid on touch, narrow layout under 820 px, manual browser checks, 60 s first-run target).

## Nav rename (2026-11-20)

- **The top-nav place "Ballots" is now "History".** Of two options (rename to History, or remove the tab), the owner chose: "1: Rename to History". The owner's reason, verbatim:
  > "Ballot" being under "Decide" and "Ballots" being past ballots is really confusing from a nav perspective.
- "Ballot" under Decide stays as it is. The internal id `log` and every storage key stay, so old backups and saved data still load.
- The button is "Save to History". The palette still finds the place with "log", "history" and "ballots".

## Keyboard workflow (2026-11-30)

- The owner asked for a deep keyboard workflow for Tabula Debate. The plan and the key map are in `KEYBOARD.md`.
- Three choices change the old spec 4.1. The owner approved all three, verbatim: "Yes, keep all three".
  - **KEYBOARD.md D1.** ⌘⇧← / ⌘⇧→ (Ctrl+Shift+Left / Right) change sheets. Before, next and previous sheet had no key.
  - **KEYBOARD.md D2.** Space starts or pauses the clock while the flow cursor has focus, not only when nothing has focus.
  - **KEYBOARD.md D3.** Esc in the entry box closes it and keeps the draft. The Cancel button still throws the draft away.

## Phone layout pass (2026-12-08)

- **Judging-for link note.** When Home opens Debate with `?program=` (a school, or `none` for "Just me"), a short muted note shows under each "Judging for" picker (Round setup and the start panel), never above the tabs. It shows only when the judge has a choice (signed in, with schools) and the round does not already use the link's choice. The words: "You chose X on Home. To use it for this round, select it in "Judging for". A new round uses it too." before the first speech; "You chose X on Home. A new round uses it. This round does not change." after it; "The school you chose on Home is not on this account." for an unknown school. For `none`, X is "Just me", the label the picker shows. The rules are `L.launchJudging` and `L.launchJudgingNote` in `logic/account.js`.
- **Account menu order.** Account rows (Sign in, Profile, Your teams, Plan and rounds, Your data, Sign-in settings), a divider, then on a phone the app rows: Format, Help, Settings, Apps. About (a small circled-i icon) is always the last row, on a phone and on a desktop. It opens `about.html` in a new tab. Every row is 44 px and left-aligned.
- **No app footer.** The owner said the footer ("About Tabula Debate · © Tabula Speech · Source code (AGPL)") took screen space with no value inside the app. It is gone from the Debate app. The About page has the copyright and the source code link, so the AGPL source stays one step from the app (account menu, About). Speech Events keeps its own footer.
- **Analysis card header.** On a desktop the header row does not change: the title, then the controls (Weigh as, Map view, + Argument, Copy Mermaid code), then Run at the right. On a phone (up to 819.98 px) only, the title and Run stay on one row and the other controls go on a row below. All Run buttons have one outlined style at all widths. Round at a glance has no Run: it is built from the flow on the device and does not call AI.
- **Phone Flow tool buttons.** Add, Compare, Check and Flow tools are one tab set: one panel is open at a time, pressing the open one closes it, and the open one shows selected. The palette and Related arguments follow the same rule. The phone button says "Check" (its accessible name stays "Flow Check", the desktop toolbar button's name). The panel heading is "Check the flow" at every width, with the line "Checks spoken order, unconfirmed entries and suggested matches after a speech." While an entry is open for edit, Add is disabled and does not show as open or selected. The phone Add form saves with "Save", so the screen has one button named "Add". Flow tools is closed at first; one press shows its row and the next press hides it. In Flow tools on a phone the buttons read "Documents", "+ Group" and "+ Options" on one row ("+ Options" uses the text "+", the same as "+ Group", with no drawn marker), and with no AI the line reads "No AI connected. Open Settings" with a small text link.
- **Phone Add form.** The heading is "Add an entry to <speech>". The fields are the ones of the desktop entry editor, in the same order: Title (it gets focus, placeholder "Title or analytic"), then Author and Year on one row, then Notes with Save and Done. Save and Done come after the fields, so Tab goes Title, Author, Year, Notes, Save, Done. It saves through `A.addItem`, the same as the desktop editor, so a phone entry is the same as a desktop entry (the phone also trims Title, as before). Enter saves, clears every field and puts focus back on Title; Done or Escape closes the form. A draft keeps all four fields. To keep the form small above the keyboard, the fields show placeholders only; the label of each field is for screen readers, and it starts with the placeholder word (for example "Year optional"; the stored field stays `date`). The phone Edit form still keeps Author and Date in "Citation (optional)"; this difference is known and can change later.
