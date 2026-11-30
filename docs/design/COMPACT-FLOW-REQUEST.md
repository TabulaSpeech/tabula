# Compact flow request

## Connor's request, verbatim

I have been reviewing the debate AI demo, and it makes a couple of things stand out really clear to me:
1. The atomic objects of the flow items are way too big. Realistically, they each need to be small items in the same way that they are on a written flow, where it's essentially the title, the author, the date, and then optionally some notes. I also think that the notes should possibly be in a different color from the other ones so that they can stand out as something that's like a note that you took.
2. As far as the AI Flow goes, where there are the brief, standard, and detailed views, I think that it should be something that is expansive. You can click on the card, and you can view the details for the card specifically at the level of detail that you are wanting. At any given time, a single card is a relatively small item, so in high-flow rounds where there may be 8 cards per document type, you can keep them relatively small. Maybe there's even a size guide where there's a setting so that you can control how big the cards are, so that there's a compact version and a standard version. In those high-flow rounds where things are happening really fast, they can stack. You can have it so that, even in those high-flow rounds, there can possibly be a setting where there can be shorthand: super readable shorthand, so that you have the shorthand title, the author, and the year. You can expand to see different levels of notes, with all of those options there. Right now, this super long single item per flow is just not going to work. I'm also looking at how the only place that you can add a document is from inside of the speeches button. If I'm not mistaken, I was pretty sure that there was a convergence of the flow into one unified flow, so that instead of there being my flow and AI flow, I'm not sure what choice was made there. I don't know if the map docs to Flow row button makes sense anymore. I think that there should be a speeches button, a document button, and a flow button. Maybe the brief, standard, and detailed is a setting where there needs to be a single icon that you can click, and then there's a dropdown toggle of the level of detail for it, instead of it being three distinct buttons. That feels kind of tacky, and for that same sort of icon to be represented on the flow object, if that makes sense. These are some immediate fixes that I think will bring a lot of value to it. I also want to explore different fonts that potentially will make it so that that sort of atomic object on the flow becomes more readable at that level of atomicity. If there needs to be a light border around the object to help it be clear and distinct from the other ones.

Obviously, something that is worth looking into is if you click on the item. Typically, I have seen it be the case, when there are multiple items, that you can hit up and down and move. I think we should think deeply about what those things are. Each card, each entry itself, needs to be drag-and-drop so that they can be moved around on the flow and for them to be really easy to move stacked within the same flow.

For there to potentially be a default: if you're wanting to extend a card, then maybe you can grab and drag it to another speech. If you're the negative, maybe grabbing and dragging is where you're answering a card. I don't know.

I think that there's a lot of work that we can go real deeply into to think through what the actual mechanics are of how people engage with the flow in a proper debate round. We should think through that meaningfully and then find ways to code up, because right now, the flow is just capturing everything in this kind of unreadable font in a very long-winded way.

It is fine and catchy for a demo or a novice round, but even for a novice round, if you've got 5 or 6 different cards that are all flowing at a meaningful level of detail and you're missing out on some of those controls, it's going to get pretty ugly pretty quick.

Let's think through how we can do this. Feel free to grill me on the design of it as well, if you need to. Ask me as many questions as we need in order to develop a proper spec, and then let's set a goal to iterate on this.

## Latest refinement, verbatim

If you can, show me some initial screenshots as well as we go along, so that I can see what it looks like.

Super important to this: you should make sure that you have a current checkout of the code as well, so that we're operating with the current baseline. When you open up the current version, there are up buttons and down buttons, which will move it one space at a time. I think that we should just get rid of that. You should be able to use keyboard navigation in order to do that. Generally speaking, it should be replaced with the items being drag-and-drop, so that makes those go away.

I'm pretty sure there was a Move item that would pick what section of the case you want for it to go, and I think that we can do better than that. Right now, a lot of the drillable functionality that was on the old version of the card, I think, probably needs to be refined at best or go away at most and be superseded by these things that we have. Let's evaluate them in the context of what's currently in existence.

## Baseline and working assumptions

The original checkout was 96 commits behind origin/main. Work now uses an isolated checkout at `/Volumes/cre-scratch/debate-flow-current`, based on `078b554e396262fcdabb10ab71e74c07d16d4841-dirty` before iteration edits (the clean base is the same SHA without `-dirty`). The original `/Users/dahlia/Code/debate` checkout remains intact. No commit or push was made.

Connor has not answered the optional preview, detail-surface, or opposing-drop questions. The working assumptions are a one-line personal-note preview, desktop side panel / phone sheet, and a new linked response for a later opposing speech. These are adjustable assumptions, not confirmed interview answers.

The earlier confirmed core mechanics remain in ATOMIC-FLOW.md. The original core request is in FLOW-FEATURE-BRIEF.md. Sharing is outside this iteration.

The current baseline already has a unified item flow, separate Documents access, a Speeches control, and a global note-length dropdown. Preserve those paths and current storage protections.

## Later movement refinement, verbatim

Also, while you're looking at drag handles, I'm curious: given that the objects are already going to be clickable and draggable as a baseline, do we want a drag handle for whatever the move item is going to be? Or should the move function be something besides just dragging, to where it indicates more that you're going to detail where something goes and for you to be able to describe that?

Can we think through what would be an elegant way to handle the movement? Also, let's think through what the actual scenario and workflow is where somebody would need to use the move feature other than drag and drop. I guess drag and drop only works on the particular argument that you're doing. If something needs to be moved to a different sheet, like to topicality or cross-applied somewhere else, I could see that being a useful case for the move function besides drag and drop.

Maybe move should include extend. I think extension is probably going to be more common than moving something outright, and so maybe we lean with that sort of a phrase. I don't know if there's common parlance for that or shorthands that we could use as some sort of visual indicator. Let's really think through what this needs to be, if anything, and how to do it.

## Confirmed cross-application choice

Question: “When you cross-apply an argument to another sheet, should we show a compact linked reference there, or keep the entry only in its original location and add a link? I recommend a linked reference so the destination sheet shows the argument being used. It would point to the same argument, not copy its text into a new independent card.”

Connor answered: “Show a linked reference (Recommended)”.

This supersedes the pending cross-application choice. It does not authorize duplicating the evidence or counting another read.


## Latest refinements, verbatim

> We're good to make whatever edits to the test we need to do. You can also use that manual to figure out what the nomenclature or iconography should be for all of the different ones. Follow its guidance for what all of the flow items should be, realistically.

> Shouldn't no link have a slash in it too?

> You'll have to tell me what all of those different icons on the card mean because there's a lot of them at this point. I'm curious if they all need to be visible at a glance or if some of them should be inside the card, etc. Tell me what they mean.
>
> Also, something that I notice is that this still happens in quite a few places, but with the one AC dropdown, the caret is hugging the absolute outside of the dropdown. That needs to be fixed.

> After you're done with this last round of changes, go ahead and send everything to the deployment agent with my approval to push it to prod.

Confirmed phone choice: “Read/review first (Recommended)”.
Approved source cues: manual has no cue; transcript uses waveform; document origin stays visible, with amber open circle for unconfirmed, green waveform for a same-speech transcript match, green check for manual confirmation, red slashed circle for explicitly not read. Missing transcription never means not read. No persistent explanation, including in expanded cards. Shared tooltip uses 800 ms hover, keyboard focus, and touch long-press. Legacy AI with unknown origin must not claim transcription.

See FLOW-NOTATION.md for sourced notation and final phone behavior.
