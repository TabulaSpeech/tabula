// Speech Events: which screen shows, from the page address (step E4). Pure. The screen lives in the address hash, so
// a reload (or a phone that drops the tab) opens the same screen of the same room (ARCHITECTURE.md §6.3: refresh-safe).
//   #/            Rooms (home)          #/new          Room setup
//   #/room/<id>   the room screen       #/rank/<id>    Rank         #/review/<id>   Review and copy
//   #/round/<id>  and  #/round/<id>/<stage>   the round-type router (EXPERIENCE.md §1.3, step S1)
//   #/history     History (step S2)    #/settings     Settings (step S2)
//   #/settings/<page>   a Settings page: timer, rounds, ai or about (SETTINGS_SUBPAGES). An unknown page opens the
//                       Settings root, so a link from a newer release still lands in Settings.
//   #/chamber, #/chamber/new, #/chamber/<id>   Congress chambers (step S6, EXPERIENCE.md §1.3): the list, setup, overview
//   #/new/<eventId>   Room setup with that event picked (the palette's "Start a round: HI", step S2). The event id is a
//                     public event code ("hi"), never a name; nothing ever goes in a query string.
// Step S3 (EXPERIENCE.md §1.3): #/ is My day. #/pick is the type picker. #/start/<cardId> is Room setup filled from a
// ballot card. #/type/<eventId> is the type page (Guide, Rules, Rounds).
// The room, rank and review routes are aliases of #/round/<id>/judge, /rank and /review: old bookmarks and live rooms
// keep working. roundTarget gives the one round-and-stage shape for all four.
// #/practice-feedback is a school-account screen: it exists only while SCHOOL_ACCOUNT_ON is true (account-flags.js).
// #/meet is My rounds (assigned rounds): it exists only while ASSIGNED_ROUNDS_ON is true (assigned-flags.js).
// Its student selection is never in the address; an old address with a query still opens it, and the screen clears it.
// Every events/js file is an ES module with named exports; only app.js boots the page.
import { SCHOOL_ACCOUNT_ON } from './account-flags.js';
import { ASSIGNED_ROUNDS_ON } from './assigned-flags.js';
import { parsePracticeRoute } from '../practice/practice-routes.js';

export const SCREENS = Object.freeze(['rooms', 'setup', 'room', 'rank', 'review', 'round', 'history', 'settings', 'pick', 'start', 'type', 'chamber', 'practice-feedback', 'season', 'meet']
  .filter((screen) => (SCHOOL_ACCOUNT_ON || screen !== 'practice-feedback') && (ASSIGNED_ROUNDS_ON || screen !== 'meet')));
const WITH_ID = ['room', 'rank', 'review'];
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const STAGE_RE = /^[a-z]{1,20}$/;
const EVENT_RE = /^[a-z0-9-]{1,20}$/;
// Screens with no id: their hash is their name.
const PLAIN = ['history', 'settings', 'pick', 'season'];
// The Settings pages under #/settings (settings-pages.js SETTINGS_PAGES has their titles).
export const SETTINGS_SUBPAGES = Object.freeze(['timer', 'rounds', 'ai', 'about']);
// The stage each old route names.
const ALIAS_STAGE = Object.freeze({ room: 'judge', rank: 'rank', review: 'review' });

// The route for a hash: { screen, id } (a round route adds stage, null when the hash names none). Anything unknown
// (or a room screen with a bad id) is the Rooms list. accountOn is a test seam; the page always uses the switch.
export function parseRoute(hash, { accountOn = SCHOOL_ACCOUNT_ON, assignedOn = ASSIGNED_ROUNDS_ON } = {}) {
  if (/^#\/practice-feedback(\?|$)/.test(String(hash || ''))) return { screen: accountOn ? 'practice-feedback' : 'rooms', id: null };
  // #/meet and #/meet/<meet id> (the link page once the token left the address): My rounds
  // (events/js/assigned-screen.js), only while the switch is on. A link (#/meet/<id>/link/<token>) never reaches here:
  // app.js takes it out of the address first.
  { const m = /^#\/meet(?:\/([A-Za-z0-9_-]{4,64}))?$/.exec(String(hash || '')); if (m) return { screen: assignedOn ? 'meet' : 'rooms', id: assignedOn && m[1] ? m[1] : null }; }
  { const practice = parsePracticeRoute(hash); if (practice) return practice; } // #/practice and its views (events/practice/)
  const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  if (!parts.length) return { screen: 'rooms', id: null };
  if (parts[0] === 'new' && parts.length === 1) return { screen: 'setup', id: null };
  if (parts[0] === 'new' && parts.length === 2 && EVENT_RE.test(parts[1])) return { screen: 'setup', id: parts[1] };
  if (parts[0] === 'chamber' && parts.length <= 2 && (parts.length === 1 || ID_RE.test(parts[1]))) return { screen: 'chamber', id: parts[1] || null };
  if (PLAIN.includes(parts[0]) && parts.length === 1) return { screen: parts[0], id: null };
  if (parts[0] === 'settings' && parts.length === 2 && STAGE_RE.test(parts[1])) return { screen: 'settings', id: SETTINGS_SUBPAGES.includes(parts[1]) ? parts[1] : null };
  if (WITH_ID.includes(parts[0]) && parts.length === 2 && ID_RE.test(parts[1])) return { screen: parts[0], id: parts[1] };
  if (parts[0] === 'start' && parts.length === 2 && ID_RE.test(parts[1])) return { screen: 'start', id: parts[1] };
  if (parts[0] === 'type' && parts.length === 2 && EVENT_RE.test(parts[1])) return { screen: 'type', id: parts[1] };
  if (parts[0] === 'round' && (parts.length === 2 || parts.length === 3) && ID_RE.test(parts[1]) && (parts.length === 2 || STAGE_RE.test(parts[2]))) {
    return { screen: 'round', id: parts[1], stage: parts[2] || null };
  }
  return { screen: 'rooms', id: null };
}

// The round and stage a route opens: { id, stage }, or null for a route that is not a round (Rooms, setup).
// stage is null for #/round/<id> with no stage; the workspace then opens its first stage.
export function roundTarget(route) {
  if (!route || !route.id) return null;
  if (ALIAS_STAGE[route.screen]) return { id: route.id, stage: ALIAS_STAGE[route.screen] };
  if (route.screen === 'round') return { id: route.id, stage: route.stage || null };
  return null;
}

// The hash for a route (the reverse of parseRoute). For setup, id is the event to pick (optional); for settings, the
// page (optional).
export function routeHash(screen, id) {
  if (screen === 'settings' && SETTINGS_SUBPAGES.includes(id)) return '#/settings/' + id;
  if (screen === 'setup') return id && EVENT_RE.test(id) ? '#/new/' + id : '#/new';
  if (screen === 'chamber') return id && ID_RE.test(id) ? '#/chamber/' + id : '#/chamber';
  if (PLAIN.includes(screen)) return '#/' + screen;
  if (screen === 'meet') return '#/meet';
  if (screen === 'round' && id) return '#/round/' + id;
  if (screen === 'start' && id && ID_RE.test(id)) return '#/start/' + id;
  if (screen === 'type' && id && EVENT_RE.test(id)) return '#/type/' + id;
  if (WITH_ID.includes(screen) && id) return '#/' + screen + '/' + id;
  return '#/';
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).routes = Object.freeze({ SCREENS, SETTINGS_SUBPAGES, parseRoute, roundTarget, routeHash });
