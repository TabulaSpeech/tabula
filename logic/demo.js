// The staged demo of the AI features (?demo=policy or ?demo=ld): a sample round plays through the real app screens.
// The sample rounds are data files (demo/*.js). Their "AI" parts are saved replies in the same shape the real AI
// returns, so the page runs them through its own code (js/demo.js answers callAI with them). Nothing here calls a
// provider or the Tabula server. assets/demo-boot.js keeps the demo apart from the judge's real data.
// One part of logic.js (pure logic, no DOM, no network). logic.js joins the parts into one API.
(function (root) {
  'use strict';
  const part = (name) => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : root.PolicyLogicParts[name]);
  const { formatFields, labelOf } = part('format');

  // The nudge at the end. Buying is not live yet (the owner wants full QA and capacity tests first), so the button
  // opens the Plans page. The "Buy a round" button shows only when the demoBuy flag is on (logic/flags.js, off).
  const DEMO_CTA = Object.freeze({
    title: 'Judge your own round',
    plans: 'See plans',
    buy: 'Buy a round',
  });

  // The sample round a ?demo= value opens, from the loaded demo files (list): the file that names that value, else the
  // first file (so ?demo alone, or an unknown value, still shows a demo). No files: null.
  function demoSample(list, param) {
    const all = (list || []).filter(Boolean);
    return all.find((s) => s.param === param) || all[0] || null;
  }

  // The ?demo= value for a round in this format (the Help menu link): the param of that format's sample round, else
  // the first file's. The format-to-value pairs live in the demo files, not here.
  function demoParamFor(list, formatId) {
    const all = (list || []).filter(Boolean);
    const s = all.find((x) => x.format === formatId) || all[0];
    return s ? s.param : '';
  }

  // Which nudge buttons show: both only on the last step, and "Buy a round" only while its flag (demoBuy) is on.
  function demoCtaButtons(o) {
    const x = o || {};
    return { plans: Boolean(x.last), buy: Boolean(x.last && x.buyOn) };
  }

  // What the demo page starts with: the round (merged into a fresh round by js/core.js) and the settings.
  // id starts with "demo-" so nothing could ever mistake it for a real round.
  function demoSeed(sample, fmt) {
    const r = sample.round;
    const copy = (o) => JSON.parse(JSON.stringify(o));
    return {
      round: Object.assign(formatFields(fmt), {
        id: 'demo-' + fmt.id,
        tournament: r.tournament, roundName: r.roundName, judge: r.judge, topic: r.topic,
        aff: copy(r.aff), neg: copy(r.neg),
        tab: 'flow', flowView: 'ai', cur: 0,
      }),
      // The welcome, the D2 note and the one-time D2 reset (L.d2Reset) are for the real app; the demo skips them. Live AI flow is on,
      // so the AI flow pass runs as it would in a real round. Auto Live Eval and auto ballot stay off: the steps run them.
      // The demo shows the AI tools, so its own switch and ticks are on (the real app starts with them off).
      settings: { setupDone: true, d2NoteShown: true, d2Reset: true, recReset: true, liveFlow: true, autoEval: false, autoBallot: false, recOn: false,
        aiTools: true, aiTicks: { liveEval: true, lens: true, impact: true, map: true } },
    };
  }

  // The steps of the demo, in order. Each step: { id, place, title, body, speech? (live), speeches? (fast) }.
  // The first two speeches play live (the transcript types in, then the AI flows it); the rest of the round is filled
  // at once; then Live Eval, the ballot draft, the decision, and the nudge.
  function demoSteps(sample, fmt) {
    const ids = (sample.speeches || []).map((s) => s.id); // the sample has only the speeches the format flows
    const name = (id) => (fmt.speeches.find((s) => s.id === id) || { label: id }).label;
    const steps = [{
      id: 'intro', place: 'flow', title: 'Set up the round',
      body: 'A full ' + labelOf(fmt) + ' round is ready to judge. Every control here is the real app.',
      detail: 'The debaters and evidence are a sample. The AI steps play saved replies, so the whole tour is free and runs in your browser.',
    }, {
      id: 'manual', place: 'flow', title: 'Flow your first argument',
      body: 'Choose + Entry in the first speech and type a note.',
      detail: 'Tab moves to the citation and notes fields. Shift+Enter adds a line. The whole flow runs from the keyboard: the arrow keys move through the flow, and Shift+→ extends an entry into the next speech. Press ? for every shortcut.',
    }];
    const speech = id => ({
      id: 'speech-' + id, place: 'flow', speech: id, title: name(id) + ' · Live flow',
      body: 'Watch the speech transcribe and Tabula flow it into entries.',
      detail: 'In a real round, Tabula transcribes each speech as it is given and flows it alongside your own notes. Your notes always stay where you put them. Pause or replay at any time.',
    });
    if (ids[0]) steps.push(speech(ids[0]));
    steps.push(
      { id: 'options', place: 'flow', title: 'Tune the AI notes',
        body: 'Open Flow options and switch the AI note length.',
        detail: 'Choose brief, standard or detailed AI notes to match how you judge. The AI help setting decides how Tabula works with your own notes.' },
      { id: 'documents', place: 'setup', title: 'Bring in the speech doc',
        body: 'Add the sample speech document to the round.',
        detail: 'Imported cards stay marked unconfirmed until you hear them read, so your flow records what was actually said. In a real round, pull docs straight from SpeechDrop.' },
      { id: 'organize', place: 'flow', title: 'Connect the clash',
        body: 'Open ⋯ on an entry to edit, move or link it. Drag an entry onto another to answer it.',
        detail: 'Extend or cross-apply carries an argument into a later speech. Flow Check compares spoken order with your flow and suggests matches. Undo restores anything you remove.' },
      { id: 'clocks', place: 'flow', title: 'Run the clocks',
        body: 'Start the speech clock, then pause it. Try a prep clock next.',
        detail: 'Speech and prep clocks for both sides follow the format. On a phone, read one speech while you time another.' },
    );
    if (ids[1]) steps.push(speech(ids[1]));
    const rest = ids.slice(2);
    if (rest.length) steps.push({
      id: 'rest', place: 'flow', speeches: rest, title: 'Finish the round',
      body: 'Load the remaining speeches. Your notes stay as they are.',
      detail: 'Every later speech gets its transcript and flow entries. Anything you already flowed stays in place.',
    });
    steps.push(
      { id: 'eval', place: 'eval', title: 'See who is ahead',
        body: 'Choose Run for Live Eval.',
        detail: 'Live Eval weighs every argument across the round and shows where each side stands, while the round is still going.' },
      { id: 'analysis', place: 'analysis', title: 'Map the round',
        body: 'Choose Run for the lens, impact calculus and the Round Map.',
        detail: 'The lens weighs the round the way one judge paradigm would. Impact calculus compares each side’s impacts by size, chance and timing. The Round Map shows every argument and what answered, extended or dropped it.' },
      { id: 'draft', place: 'ballot', title: 'Draft the ballot',
        body: 'Pick the fields you want drafted, then choose Draft.',
        detail: 'Tabula drafts the decision, reason and speaker feedback from the round. You choose what goes onto the ballot.' },
      { id: 'decision', place: 'ballot', title: 'Make it your decision',
        body: 'Insert the parts you want, then edit the ballot in your own words.',
        detail: 'The decision is always yours. Rewrite the reason and speaker feedback until they say exactly what you mean.' },
      { id: 'end', place: 'ballot', title: DEMO_CTA.title,
        body: 'Keep exploring here, or choose “See plans” to judge your next round with Tabula AI.',
        detail: 'This tour is free. In a real round, Tabula AI on a personal plan uses one round from your balance. Choose “Check my rounds” to see your balance or get more.' },
    );
    return steps;
  }

  // The saved AI answer for a hosted job (L.HOSTED_TASKS names: flow, eval, ballot, ...). extra.speech names the speech
  // for a flow pass. A job the demo has no answer for gives null (the page then says so). A copy, so the app may change it.
  function demoReply(sample, job, extra) {
    const copy = (o) => (o == null ? null : JSON.parse(JSON.stringify(o)));
    if (job === 'flow') {
      const sp = (sample.speeches || []).find((s) => s.id === (extra && extra.speech));
      return sp ? copy(sp.flow) : { sheets: [] };
    }
    if (job === 'eval') return copy(sample.eval);
    if (job === 'ballot') return copy(sample.ballot);
    if (job === 'lens' || job === 'impacts' || job === 'map') return copy(sample.analysis && sample.analysis[job]);
    return null;
  }

  // A transcript cut into pieces about n words long, so it can type in as live transcription does.
  function transcriptChunks(text, n) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const size = Math.max(1, Math.floor(n) || 1);
    const out = [];
    for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(' '));
    return out;
  }

  // The transcript of a speech in the sample ('' for a speech the sample does not have).
  function demoTranscript(sample, speechId) {
    const sp = (sample.speeches || []).find((s) => s.id === speechId);
    return sp ? sp.transcript : '';
  }

  const api = { DEMO_CTA, demoSample, demoParamFor, demoCtaButtons, demoSeed, demoSteps, demoReply, transcriptChunks, demoTranscript };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).demo = api;
})(typeof window !== 'undefined' ? window : globalThis);
