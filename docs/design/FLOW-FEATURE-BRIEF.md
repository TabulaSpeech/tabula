# Original flow feature request

This file preserves the original task for implementation and independent review.
Later confirmed decisions in [ATOMIC-FLOW.md](ATOMIC-FLOW.md) and
[SHARED-FLOWS.md](SHARED-FLOWS.md) refine this request and take precedence where
they resolve an earlier possibility. Those documents are still interview drafts.

## Original user request (verbatim)

I have an idea for a feature that I want for us to spec out when judges or students or coaches are flowing.  Right now, AI flowing happens in two different paths: &#x20;

- You can drop documents in or import them via SpeechDrop.
- They come in via the transcript.

&#x20; Interestingly enough, both of them just sort of naively flow things to the flow, and that's great, but I want to talk through some different scenarios: &#x20;

1. If you are importing things via SpeechDrop, it may be the case that certain things that are imported via the file path don't actually get read. They can be cut for time or whatever that may be. In this instance, having cards as unique atomic objects that can have an X so that you can delete them, or that you can drag and drop and move to different places. For example, if somebody doesn't get to something but they're planning on bringing it up in the next constructive, then you can just sort of drag that over. Importantly, if things get reordered, like the file (this is the second case), if the file that is imported ends up being read in a different order, then if it says topicality DA1, DA2, and you end up going DA2, topicality, DA1, the transcript is going to know that.  If you are just doing it from the file import, it's probably going to import it according to the order the things were in. One can correct in one of two ways: &#x20;
   - Having those objects be able to move, where you can either drag and drop them in the flow.
   - Maybe have an up, down, delete deal for the flow, where you can press down and it'll move the object below the other one.

   &#x20; I feel like this sort of atomicity of the flow items would offer a nice, clean, snapable grid that allows for those other features to work even better.  Importantly, when you are typing into the flow for the main flow, being able to type them in as objects, and maybe there are some hotkeys for this: &#x20;
   - If you expect an object to have a title, an author, and a date, you can tab through those.
   - You can do Control+Shift+Enter to just close out the object, so that if all you have is a title and you need to move on, you can go fast.

   &#x20; I think that flow mechanics and object logic, paired in with how the AI maps and operates things and the harmonic between the file import and the transcription, can notice that orders are changing based off of mutual language that's identified: noticing when the order is off and then recommending that things get switched if and when that does happen. Maybe that only happens at the end of the round, so that you are not constantly rechecking it.  I feel like that would actually allow for people to spend a whole lot less time focusing on the flow and would empower both the debaters and the judges significantly more than just the current one. The current one's already good, but I feel like this would be way better.  Can we feel free to grill me deeply on the overall design of this, and then let's implement this feature?

## Latest direction for the two follow-up chats

The user asked to create one new session for each topic. They want only a little
more interviewing and believe there is enough to start building.

Core flow mechanics: finish a concrete spec, then implement the feature. Use the
confirmed decisions in ATOMIC-FLOW.md. Design the item model for eventual sharing.

Shared flows: finish a thorough, settled spec that states all system, storage,
privacy, and data implications before building sharing. Implement live sharing
after the core mechanics. Use the confirmed decisions in SHARED-FLOWS.md.

The latest confirmed sharing decision is a maximum 30-day lifetime for recovery
backups. Restore must not bring back permanently deleted content, expired
history, or revoked access. The 90-day history clock does not reset on opening.

The app repository is `/Users/dahlia/Code/debate`. Its cloud service is
`/Users/dahlia/Code/tabula-cloud`. The Codex Tabula project currently points at
`/Users/dahlia/Code/tabula-sites-buy`, which contains marketing sites, not this app.

There are extensive pre-existing uncommitted edits in the app and cloud workspace.
Do not revert them. The core chat owns ATOMIC-FLOW.md and core feature changes.
The sharing chat owns SHARED-FLOWS.md and should stay spec-only at this stage.

## Owner's verification and workspace rules

- Use short, plain sentences and active voice. Explain technical words.
- For choices, give at most two options and recommend one.
- Read each repository's `.claude/gates.json` and run its commands before calling
  the deliverable done. The app commands are `node --test` and
  `node check-publish.mjs`. Report each command and result.
- Never weaken or skip a gate or test assertion. Stop and report a gate/spec conflict.
- New behavior needs tests. Each new test starts with a one-line intent header
  that explains why the behavior matters and what a regression would break.
- For non-trivial deliverables, run verification-critic and architecture-reviewer
  agents in parallel, in clean context. Give them this original request and the
  confirmed refinements. Resolve BLOCK / DO NOT SHIP findings before completion.
- Large renders, footage, downloads, and models belong on `/Volumes/cre-ssd`
  or `/Volumes/cre-scratch`, not the Mac's main disk.
- Do not commit or push unless Connor explicitly asks. A settled spec is not,
  by itself, authorization to run `git commit`.
- Never print or copy secrets, tokens, auth files, or environment values.
