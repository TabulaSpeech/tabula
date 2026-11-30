# Argument labels and phone refinement

Status: implemented working library, based on the National Debate Project manual. Not every format uses one standard.

## Connor's request

The phone reference screenshot is too messy. Desktop looks good. Refine the full phone layout, explain the existing symbols, and show an expanded desktop entry.

Connor proposed H for harms, I for inherency, S for solvency, A1/A2 for advantages, U for uniqueness, and /U for an answer to a DA. They asked whether AI, imported documents, and manual shorthand could supply these labels.

## Proposed notation

| Label | Meaning | Recognition |
| --- | --- | --- |
| H | Harms | Explicit H prefix or a Harms heading |
| Inh | Inherency | Explicit Inh prefix, Inherency heading, or I: in clear Case context |
| S | Solvency | Explicit S prefix or a Solvency heading |
| A1, A2, … | Numbered advantage | Explicit A-number prefix or numbered Advantage heading |
| U | Uniqueness | Explicit U prefix or a Uniqueness heading |
| N/U | Not unique | Explicit N/U prefix or a Non-unique / Not unique heading |

- Show one small argument label beside the title. It is distinct from source, read status, and action icons.
- Keep the original title and notes. A label never replaces the author's text.
- Do not classify a title from its first letter. Recognize an explicit standalone prefix or full heading.
- Infer semantic labels from AI/document content only when there is sufficient context. Ambiguous entries remain unclassified.
- Allow correction and clearing. A manual choice takes precedence over later AI inference.
- Keep the vocabulary extensible by format. Do not add further labels without settling their meanings.
- Use N/U for not unique. Do not label every answer to uniqueness N/U. An answer can link to U without itself asserting that uniqueness is false.
- Research: the National Debate Project Policy Debate Manual (2006), printed page 11, lists “not unique N/U.” It also lists I for both impact and inherency. Do not infer the latter from an ambiguous I prefix without sheet/heading context. Source: https://milwaukeedebateleague.org/wp-content/uploads/Documents/Emory-University-Policy-Debate-Manual.pdf
- Connor recalled N/U and requested research on 2026-11-29. The source supports that spelling; the user then authorized following the manual for the label library.

## Phone direction

The existing phone layout spends excessive space on navigation and controls. The first working revision reduces the header to one row, hides redundant viewed-speech status when viewing the paused clock speech, removes the redundant entry group picker when a sheet has one group, and puts prep controls in the Clocks view. In comparison view, card actions live behind opening the card rather than consuming each narrow column.

Confirmed on 2026-11-29: read/review first, with an Add action that opens entry. Keep live typing available.

Resolved: Connor explicitly authorized updating tests to the read/review default. The existing offline, draft, entry, and keyboard assertions remain; tests now open Add first.

The current symbol legend and expanded desktop screenshot were shared with Connor. The populated phone screenshot is `/Volumes/cre-scratch/flow-compact-views/mobile-refined-390-dark.png`. The phone changes are still being evaluated, not declared finished.

## Final working behavior

- Read/review is the initial phone mode. Add opens quick entry. Done or Escape closes it and returns focus. Drafts persist by speech/group. Leaving entry open retains live-entry mode through reload. A new round starts in review mode.
- Edit, Remove, and Related / respond live inside card options. Extend / cross-apply stays directly available. The duplicate detail glyph is removed; the title opens details.
- Native dropdowns keep native option selection with an inset drawn caret. Multi-select and list boxes retain native appearance; forced colors restore native appearance.
- Source icons reuse the approved FlowSource renderer and shared tooltip. No persistent source/status explanation appears in collapsed or expanded cards. Old read/source marks are removed. Extension and answer-link marks remain separate.
- Argument labels display beside the title. The source title and notes remain unchanged. Manual, document, transcript, and earlier AI entries share the same prefix/heading recognition. No new provider call or cloud dependency is introduced.
- An optional occurrence.notation stores a manual choice. An empty string explicitly clears it. Missing means automatic recognition from the current title and clear sheet/group context. Unknown values render no label. Changing this choice increments rev. Extension copies a manual choice, but starts with unconfirmed reading as before. Round export/import preserves the optional field.
- This library recognizes clear text, not guessed substance. I: remains unclassified without clear Case/inherency or DA/impact context. Ordinary prose beginning “I think” never becomes inherency. General words like “because” and mathematical arrows stay in notes rather than becoming item roles.

| Label | Meaning |
| --- | --- |
| H; A1, A2, … | Harms; numbered advantages (Connor's requested numbering) |
| Inh; S; sig | Inherency; solvency; significance |
| U; N/U; L; N/L; ! | Uniqueness; not unique; link; no link; impact |
| CP; DA; T; K; P | Counterplan; disadvantage; topicality; kritik; plan |
| OV; UV; Obs | Overview; underview; observation |
| DR; F; std; Θ; TH; VI | Decision rule; fiat; standard; theory; threshold; voting issue |
| t/o; T/; o/w; Ø | Takeout; turn; outweighs; dropped or conceded |

NL is accepted as an alias for N/L. The National Debate Project manual lists NL; Kansas State's debate worksheet uses N/L. Display N/L as Connor requested: https://www.k-state.edu/debate/virtualroom/DaAnswers.htm.

T/, o/w and Ø require an explicit symbol or a manual selection. Do not derive dropped/conceded status from silence. These labels describe the note; they do not assert an adjudicated result or change read status.


## Approved follow-up

Connor said “Yep, implement and push all these changes” after approving: detail anchored over the selected card; a clickable label badge with a compact picker; direct unconfirmed/read/not-read icon controls at the bottom of the opened card; removing persistent movement helper text in favor of handle tooltips. The pencil remains restricted to user-entered/edited personal notes. AI evidence is not relabeled as user advice. This supersedes the side-panel placement and label/read-status dropdowns.


### Detail control polish

The user requested smaller colored read symbols, one footer row with editing/navigation on the left and reading states on the right, and removal of the duplicate detail heading and full-width picker. Symbols are 14px inside 44px targets: amber unconfirmed, green confirmed read, red explicitly not read. Shapes and selected outlines preserve non-color cues. Edit, Previous, Next and status controls share a row. On the narrowest screens, navigation uses accessible arrows. The selected detail level sits in a quiet compact control in the header, with an accessible name but no duplicate visible label.


### Single-row card header

Connor approved keeping argument label and source/read cue on the left and options on the right, with Extend and relationship indicators moving into options when width is limited. Cards at or below260px use this compact header. Shared-column speech labels remain visible with the title. The main grid retains a148px minimum column width. Touch comparison columns retain a136px minimum and scroll within the comparison row at the narrowest width; targets and icons are not shrunk or clipped.
