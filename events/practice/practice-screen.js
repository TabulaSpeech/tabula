// Practice on your own: the screen for every #/practice address (practice-routes.js). app.js makes it once:
// screens.practice = createPracticeScreen(env). It holds the practice store and the one draft, and shows one view at
// a time: home, the room, the runs or the pieces. Keys come in the 'practice' scope (keys.js): Space starts and stops
// the clock, M marks a section.
// Local-first: nothing here calls the network. It reads no AI gate, and it imports no settings or AI module.
import { createPracticeStore } from './practice-api.js';
import { createPracticeDraft } from './practice-draft.js';
import { parsePracticeRoute } from './practice-routes.js';
import { createPracticeHome } from './practice-home.js';
import { createPracticeRoom, practiceEvents } from './practice-room.js';
import { createRunsView } from './practice-runs-view.js';
import { createPiecesView } from './practice-pieces-view.js';

export const PRACTICE_SCOPE = 'practice'; // a copy of keys.js PRACTICE_SCOPE (this folder does not import keys.js); keep in sync

// env: the page's env (app.js): { el, ui, data, store, now(), settings(), rooms() }.
export function createPracticeScreen(env) {
  const practice = createPracticeStore(env.store, { now: env.now, nav: globalThis.navigator });
  const drafts = createPracticeDraft(env.store);
  let events = null;
  const shared = {
    env, practice, drafts,
    pending: { pieceId: null, speaker: false },
    events: () => (events || (events = practiceEvents(env.data))),
    eventOf: (id) => shared.events().find((e) => e.id === id) || null,
    // The last event practiced: the draft's, else the last run's.
    lastEvent: () => { const d = drafts.draft(); const r = practice.recentRuns(1)[0]; return (d && d.event) || (r && r.event) || null; },
    names: () => ({ pieceOf: (id) => practice.piece(id), eventOf: (id) => shared.eventOf(id) }),
    refresh: () => { if (view && view.refresh) view.refresh(); },
  };
  const room = createPracticeRoom(shared);
  const views = { home: createPracticeHome(shared, room), room, runs: createRunsView(shared), pieces: createPiecesView(shared) };
  let view = null;

  return {
    scope: PRACTICE_SCOPE,
    // route: parsePracticeRoute(...), or anything else (app.js passes the route's id): then the address is read again.
    show(route) {
      const r = route && route.screen === 'practice' && route.view ? route : parsePracticeRoute(location.hash, shared.events().map((e) => e.id)) || { view: 'home', arg: null };
      // A room for a code that is not an event is home (a label slug also looks like a code).
      const v = r.view === 'room' && !shared.eventOf(r.arg) ? 'home' : r.view;
      // A fallback to home cleans the address, so text typed after #/practice/ does not stay in the bar.
      if (v === 'home' && location.hash !== '#/practice') history.replaceState(null, '', location.pathname + location.search + '#/practice');
      // The one-shot asks from home and a piece page (open the speaker view, practice this piece) count for the next
      // room only.
      if (v !== 'room') { shared.pending.pieceId = null; shared.pending.speaker = false; }
      if (view && view.hide) view.hide();
      if (v === 'room') { view = room; room.show(r.arg); return; }
      if (v === 'runs') { view = views.runs; view.show(); return; }
      if (v === 'pieces' || v === 'piece') { view = views.pieces; view.show(v === 'piece' ? r.arg : null); return; }
      view = views.home; view.show();
    },
    hide() { if (view && view.hide) view.hide(); view = null; },
    run(action) { return view === room ? room.run(action) : false; },
    refresh: () => shared.refresh(),
  };
}
