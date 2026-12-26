import { escapeHtml as esc } from '../../core/sheets.js';
import { sampleRoom, speech, manualNote, draft, createPlayback } from './scenario.js';
import { parseRoute, roundTarget } from '../js/routes.js';
import { stagesOf } from '../js/profile-layer.js';
import { findRoom } from '../js/room.js';
import { SAMPLE_AI_ON } from './ai-chapter.js';
// Deep links for the "More of the beta" chapter: each screen is in docs/events/RELEASE-NOTES.md "Beta".
const BETA_LINKS = [{hash:'#/', name:'myday', label:'My day'}, {hash:'#/season', name:'season', label:'My season'}, {hash:'#/chamber', name:'congress', label:'Congress (beta)'}];
// frame: how far the sample round has come when the chapter shows (scenario.js sampleRoom).
// ai: the chapter shows an AI tool, so it is left out while the sample's AI is off (ai-chapter.js).
const CHAPTERS = [
  {id:'setup', frame:0, tryLabel:'Begin', title:'Set the room', stage:'type', text:'Pick the event and its rules, then start the round.', try:'Choose the event and rules. Enter A12 and B07 on separate lines.', detail:'This sample Original Oratory room runs NSDA district rules with a 10-minute limit. Maya Chen speaks on a repair table. Jordan Ellis speaks on a quiet bench.'},
  {id:'speech', frame:1, tryLabel:'Try the timer', title:'Follow a speech', stage:'room', text:'Follow Maya’s speech, then run the timer.', try:'Start and stop the timer. Select another speaker to see their sheet.', detail:'The timer tracks speech time, grace and overtime against the event rules. Speaker view, in Room options, turns a full-screen clock toward the speaker. The captions here let you follow the sample speech.'},
  {id:'notes', frame:2, tryLabel:'Try notes', title:'Write useful notes', stage:'room', text:'Read the sample observation below. Try writing your own feedback.', try:'Edit the comment. Mark a tag as a strength, then open Speaker details for the private note.', detail:'Comments go on the ballot. Private notes and rule flags stay with you. Sentence starters for the event help you write feedback a student can act on: one observation, one next step.'},
  {id:'polish', frame:3, ai:true, tryLabel:'Try review', title:'Polish your words with AI', stage:'review', text:'See AI clarify the judge’s own comment.', try:'Open the AI edit beside the sample comment and compare both versions.', detail:'AI clean-up tightens your wording and keeps your judgment. Compare Original and Suggested, then choose Use this or Keep mine. Use this never overwrites a comment you changed after the draft opened. It runs on your own AI key. In this sample, Clarify works on the whole sample comment.'},
  {id:'decide', frame:4, tryLabel:'Try ranking', title:'Make your decision', stage:'rank', text:'The sample judge ranks Maya first for addressing safety.', try:'Set your ranks or ratings, then write the reason for your decision.', detail:'You set every rank. Tabula never ranks speakers, and it holds the event rules for you: an over-grace speaker cannot be ranked first. Choose a different order if you see it differently.'},
  {id:'beta', frame:5, tryLabel:'Try the beta', title:'More of the beta', stage:'room', text:'Speech Events also has Speaker view in Room options, My day, My season and Congress chambers.', try:'Start the timer, then open Room options and choose Speaker view.', detail:'Speaker view is a full-screen clock you can turn toward the speaker. My day lists today’s rounds. My season counts your rounds by event and tournament. Congress chambers are in beta. Install Speech Events from your browser, and it opens with no internet once it is ready.'},
  {id:'finish', frame:6, tryLabel:'Try copying', title:'Finish the ballot', stage:'review', text:'Copy each part into the tournament site and submit it there. Then save a PDF.', try:'Copy the ranks, each comment and the reason. Then choose Save as PDF.', detail:'Each Copy marks that part done, so you always know what is left. Copy all and Print are in the ⋯ menu. Rounds stay on your device and work offline.'}
];
const chapters = CHAPTERS.filter(c => SAMPLE_AI_ON || !c.ai);
export function mountDemo(env) {
  const box = document.createElement('section'); box.className = 'events-demo'; box.setAttribute('aria-label', 'Sample round guide');
  document.querySelector('#main').prepend(box);
  let chapter = 0, caption = 0, mode = 'watch', playing = false, expanded = false;
  let practiceId = null;
  const is = id => chapters[chapter].id === id; // chapters are named, so adding one moves no other check
  let starting = false;
  const capturePractice = () => {
    const target = roundTarget(parseRoute(location.hash));
    if (mode === 'try' && starting && target && target.id !== 'events-watch' && findRoom(env.rooms(), target.id)) { practiceId = target.id; starting = false; }
  };
  const screen = env.el;
  let cue = null, dismissed = null, frame = 0, disposed = false, message = '';
  const used = new Set();
  // A screen may replace a control after input. Its cue remains dismissed across that redraw.
  const cueKey = el => el ? [el.id, el.dataset.demo, el.dataset.vact, el.dataset.ract, el.dataset.tact, el.dataset.id, el.dataset.what].join('|') : null;
  const visible = el => el && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[inert]') && el.getClientRects().length && el.checkVisibility();
  const first = selector => [...screen.querySelectorAll(selector)].find(visible);
  function target() {
    if (screen.dataset.routing === 'true') return null;
    if (mode === 'watch') return box.querySelector(`[data-demo="${is('speech') ? 'play' : 'try'}"]`);
    if (is('setup')) {
      const paste = first('#setup-paste');
      if (paste) return paste.value.trim() ? first('#setup-start') : paste;
      return box.querySelector('[data-demo="next"]');
    }
    if (is('speech')) return first('.timer-go[data-tact="startstop"]');
    if (is('notes')) return first('#notes');
    if (is('polish')) {
      if (first('[data-clean-panel]')) return first(used.has('clean-original') ? '[data-vact="clean-use"], [data-vact="clean-keep"]' : '[data-vact="clean-original"], [data-vact="clean-keep"]');
      if (used.has('clean-use') || used.has('clean-keep')) return box.querySelector('[data-demo="next"]');
      return first('[data-vact="clean"]');
    }
    if (is('decide')) return first(used.has('rank') ? '#rank-reason, [data-ract="tap"]' : '[data-ract="down"], [data-ract="tap"], [data-ract="num"], [data-ract="word"], [data-ract="pick"]');
    if (is('beta')) {
      if (!used.has('speaker')) {
        const item = [...document.querySelectorAll('[role="menuitem"]')].find(el => visible(el) && el.textContent.trim() === 'Speaker view');
        if (item) return item;
        return screen.querySelector('[data-sv="open"]') ? first('#room-more') : first('.timer-go[data-tact="startstop"]');
      }
      const back = [...document.querySelectorAll('[data-sv="back"]')].find(visible);
      if (back) return back;
      for (const {hash, name} of BETA_LINKS) if (!used.has('link-' + hash)) return box.querySelector(`[data-demo-link="${name}"]`);
      return box.querySelector('[data-demo="next"]');
    }
    if (is('finish')) return first('[data-vact="copy"].primary') || (findRoom(env.rooms(), practiceId)?.state === 'done' ? first('[data-vact="print"]') : null);
    return null;
  }
  function instruction(next) {
    if (message) return message;
    if (mode === 'watch' && playing) return `Maya’s speech, part ${caption+1} of ${speech.length}. Pause or skip ahead at any time.`;
    if (mode === 'watch') return chapters[chapter].text;
    if (is('setup') && next?.id === 'setup-start') return 'Check the roster preview, then start the round.';
    if (is('setup') && practiceId) return 'Your room is ready. Continue to the timer.';
    if (is('polish') && first('[data-clean-panel] [role="status"]')) return 'Drafting a clearer version…';
    if (is('polish') && first('[data-clean-panel]')) return first('[data-vact="clean-original"]') ? 'Compare Original and Suggested. Choose Use this or Keep mine.' : 'The sample clarifies only its own comment. Keep your words as written.';
    if (is('polish') && (used.has('clean-use') || used.has('clean-keep'))) return 'Your choice is on the ballot below. Continue to your decision.';
    if (is('decide') && next?.id === 'rank-reason') return 'The order changed below. Write why you chose it.';
    if (is('beta')) {
      if (next?.matches('.timer-go')) return `Choose ${next.textContent.trim()} to run the timer. Speaker view needs a speaker up.`;
      if (next?.matches('[role="menuitem"]')) return 'Choose Speaker view.';
      if (next?.dataset.sv === 'back') return 'This is Speaker view. Choose Back to judge view to return to the room.';
      if (next?.id === 'room-more') return 'Open Room options. Speaker view is in the menu.';
      if (next?.dataset.demoLink) return `Open ${next.textContent.trim()}.`;
      if (next?.dataset.demo === 'next') return 'Continue to finish the ballot.';
    }
    if (is('finish')) {
      const room = findRoom(env.rooms(), practiceId);
      if (room?.state === 'done') return 'Everything is copied. Choose Save as PDF to keep a copy.';
      if (next) return `Next: ${next.textContent.trim().replace(/\s+/g, ' ')}. Each copied part marks your progress.`;
      return 'Complete the ranks and comments first. Use Back for your decision or Chapters for notes.';
    }
    return chapters[chapter].try;
  }
  function updateCue() {
    frame = 0;
    if (disposed) return;
    const next = target();
    if (cue !== next) { cue?.classList.remove('events-demo-target'); cue = next; }
    if (cue && cueKey(cue) !== dismissed) cue.classList.add('events-demo-target');
    const show = box.querySelector('[data-demo="show"]');
    if (show) show.hidden = !next || box.contains(next);
    const body = box.querySelector('[data-instruction]');
    const text = instruction(next);
    if (body && body.textContent !== text) body.textContent = text;
  }
  function scheduleCue() { if (!disposed && !frame) frame = requestAnimationFrame(updateCue); }
  env.onRendered = () => { screen.inert = mode === 'watch'; screen.dataset.routing = 'false'; scheduleCue(); };
  const clock = createPlayback({advance: () => { if (mode !== 'watch' || !is('speech')) return false; if (caption >= speech.length - 1) { playing = false; paint(); return false; } caption++; paint(); return true; }});
  const pause = () => { clock.pause(); playing = false; };
  function open() {
    capturePractice(); pause();
    screen.inert = true;
    screen.dataset.routing = 'true';
    const c = chapters[chapter];
    if (mode === 'watch') env.saveRoom(sampleRoom(env.data, 'events-watch', c.frame));
    else if (!is('setup') && !practiceId) { practiceId = 'events-practice'; env.saveRoom(sampleRoom(env.data, practiceId, 3)); }
    const id = mode === 'watch' ? 'events-watch' : practiceId;
    starting = mode === 'try' && is('setup') && !practiceId;
    let stage = is('setup') ? (mode === 'watch' ? 'type' : practiceId ? 'room' : 'setup') : c.stage;
    if (stage === 'rank' && !stagesOf(findRoom(env.rooms(), id)?.profile).includes('rank')) stage = 'review';
    const target = is('setup') && (mode === 'watch' || !practiceId) ? 'oo' : id;
    const previous = location.hash;
    env.go(stage, target);
    if (location.hash === previous) env.reload();
    const detail = box.querySelector('[data-guide]'); if (detail) detail.open = expanded;
    paint();
  }
  function paint(status = '') {
    message = status;
    if (box.querySelector('[data-guide]')) expanded = box.querySelector('[data-guide]').open;
    const c = chapters[chapter];
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.demo : null;
    const label = c.tryLabel;
    box.innerHTML = `<div class="demo-top"><span class="demo-count" aria-label="Sample, chapter ${chapter+1} of ${chapters.length}, ${mode === 'watch' ? 'Watch example' : 'Practice'}">Sample · ${chapter+1}/${chapters.length}</span><div class="demo-tools">
      <div class="demo-chapter-pick"><select aria-label="Demo chapters" data-chapters><option value="" selected disabled>Chapters</option>${chapters.map((v,i)=>`<option value="${i}">${i+1}. ${esc(v.title)}</option>`).join('')}</select></div>
      <button class="b quiet small" data-demo="more" aria-expanded="${expanded}" aria-controls="demo-detail">Details</button><a class="b quiet small" href="./#/new" aria-label="Leave sample · Start a real round">Exit</a></div></div>
      <div class="demo-task"><h2 tabindex="-1" id="demo-heading">${esc(c.title)}</h2><p data-instruction role="status">${esc(status || (mode==='watch'?c.text:c.try))}</p></div>
      <div class="demo-actions">${mode==='watch' && is('speech')?`<button class="b primary" data-demo="play">${playing?'Pause':'Play speech'}</button>`:''}
      <button class="b ${mode==='watch' && !is('speech')?'primary':'quiet'}" data-demo="try">${mode==='watch'?label:'Watch'}</button>
      <button class="b" data-demo="show" hidden>Show me</button>
      ${is('beta')?`<p>${BETA_LINKS.map(({hash, name, label}) => `<a class="b quiet small" href="${hash}" data-demo-link="${name}">${esc(label)}</a>`).join('')}</p>`:''}
      <nav class="demo-nav" aria-label="Guide steps"><button class="b quiet" data-demo="back" ${is('setup')?'disabled hidden':''}>Back</button><button class="b" data-demo="next" ${chapter===chapters.length-1?'disabled hidden':''}>Next</button></nav></div>
      ${is('speech') && mode==='watch'?`<div class="demo-caption"><strong>Maya Chen · The repair table · ${caption+1} of ${speech.length}</strong><p>${esc(speech[caption])}</p><div class="demo-tools"><button class="b quiet small" data-demo="line">Next caption</button><button class="b quiet small" data-demo="replay">Replay speech</button></div></div>`:''}
      <details data-guide id="demo-detail" ${expanded?'open':''}><summary class="sr-only" tabindex="-1">About this sample</summary><p>${esc(c.detail)}</p>
      ${is('notes')?`<p><strong>Sample manual note:</strong> ${esc(manualNote)}</p>`:''}
      ${is('polish')?`<p><strong>Suggested version:</strong> ${esc(draft)}</p>`:''}
      <p>A sample round with fictional speakers. Reloading starts it fresh. Watch and Restart keep your practice edits.</p><div class="demo-tools"><button class="b quiet" data-demo="skip">Skip to practice</button><button class="b quiet" data-demo="restart">Restart guide</button></div></details>`;
    if (focus) box.querySelector(`[data-demo="${focus}"]`)?.focus();
    scheduleCue();
  }
  function click(event) {
    const action = event.target.closest('button[data-demo]')?.dataset.demo;
    if (!action) return;
    if (action === 'more') { const detail = box.querySelector('[data-guide]'); detail.open = !detail.open; expanded = detail.open; event.target.setAttribute('aria-expanded', String(expanded)); return; }
    if (action === 'show') { dismissed = null; updateCue(); if (cue && !box.contains(cue)) { cue.scrollIntoView({block:'center', behavior:'instant'}); cue.focus({preventScroll:true}); } return; }
    if (action === 'play') { if (playing) pause(); else { playing = true; clock.play(); } paint(); return; }
    if (action === 'line' || action === 'replay') { pause(); caption = action === 'replay' ? 0 : Math.min(speech.length-1, caption+1); paint(); return; }
    capturePractice();
    if (mode === 'try' && starting && !practiceId && (action === 'next' || action.startsWith('chapter-'))) {
      // Skip to practice sits in Details: open it, so the control the message names is on screen.
      expanded = true; paint('Start the room below first. Or use Skip to practice for a ready-made sample.'); return;
    }
    pause(); caption=0; used.clear(); dismissed=null;
    if (action.startsWith('chapter-')) chapter=Number(action.slice(8));
    if (action==='back') chapter=Math.max(0,chapter-1);
    if (action==='next') chapter=Math.min(chapters.length-1,chapter+1);
    if (action==='try') { mode=mode==='watch'?'try':'watch'; expanded=false; }
    if (action==='skip') {mode='try'; chapter=1; expanded=false;}
    if (action==='restart') {mode='watch';chapter=0;expanded=false;}
    open(); box.querySelector('#demo-heading').focus();
  }
  const choose = event => {
    if (!event.target.matches('[data-chapters]')) return;
    const value = event.target.value;
    event.target.value = '';
    click({target:{closest:() => ({dataset:{demo:`chapter-${value}`}})}});
  };
  const interact = event => {
    if (playing) { pause(); paint(); }
    const control = event.target.closest('[data-vact], [data-ract]');
    if (event.type === 'click' && control) { if (control.dataset.vact) used.add(control.dataset.vact);
      else if (['up','down','tap','fix'].includes(control.dataset.ract)) used.add('rank'); }
    if (cue?.contains(event.target)) { dismissed = cueKey(cue); cue.classList.remove('events-demo-target'); }
    scheduleCue();
  };
  // Speaker view opens from the "Room options" menu, which sits outside the room screen.
  const speakerOpened = event => {
    const item = event.target.closest?.('[role="menuitem"]');
    if (!is('beta')) return;
    if (item && item.textContent.trim() === 'Speaker view') used.add('speaker');
    setTimeout(scheduleCue, 0); // Speaker view and the menu sit outside the screen the observer watches.
  };
  const visitedLink = () => { if (is('beta')) for (const {hash} of BETA_LINKS) if ((location.hash || '#/') === hash) used.add('link-' + hash); };
  const hide = () => { if (document.hidden) {pause(); paint();} };
  const stop = () => { capturePractice(); pause(); paint(); };
  const observer = new MutationObserver(scheduleCue);
  observer.observe(screen, {childList:true, subtree:true});
  // Menus and Speaker view open outside the screen, as direct children of the page body.
  const outside = new MutationObserver(() => { if (is('beta')) scheduleCue(); });
  outside.observe(document.body, {childList:true});
  box.addEventListener('click',click);
  box.addEventListener('change',choose);
  screen.addEventListener('click',interact);
  screen.addEventListener('input',interact);
  window.addEventListener('resize',scheduleCue);
  // One hashchange handler: record a visited beta link before stop() repaints the guide.
  const onHash = () => { visitedLink(); stop(); };
  window.addEventListener('hashchange',onHash);
  document.addEventListener('click',speakerOpened,true);
  document.addEventListener('visibilitychange',hide);
  const cleanup = () => {
    if (disposed) return;
    disposed = true; pause(); observer.disconnect(); outside.disconnect(); cancelAnimationFrame(frame);
    cue?.classList.remove('events-demo-target'); delete env.onRendered; screen.inert = false;
    box.removeEventListener('click', click); box.removeEventListener('change',choose);
    screen.removeEventListener('click',interact); screen.removeEventListener('input',interact);
    window.removeEventListener('resize',scheduleCue); window.removeEventListener('hashchange', onHash); document.removeEventListener('click', speakerOpened, true);
    window.removeEventListener('pagehide',suspend); window.removeEventListener('pageshow',resume); document.removeEventListener('visibilitychange', hide); box.remove();
  };
  const suspend = () => { pause(); paint(); observer.disconnect(); outside.disconnect(); cancelAnimationFrame(frame); frame = 0; cue?.classList.remove('events-demo-target'); };
  const resume = () => { observer.observe(screen, {childList:true, subtree:true}); outside.observe(document.body, {childList:true}); scheduleCue(); };
  window.addEventListener('pagehide',suspend);
  window.addEventListener('pageshow',resume);
  open();
  return cleanup;
}
