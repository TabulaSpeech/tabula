// Speech Events step S2 (docs/events/EXPERIENCE.md §1.1, §7, §8.5): the device settings and the backup file. Pure: no
// DOM, no storage, no clock. settings-screen.js draws the Settings screen; app.js saves.
//
// Step S4 adds drawGapMin, the F2 draw gap (6, 7, 10 or 12 minutes; DRAW_GAPS and drawGapOf below).
// Deferred to later steps (EXPERIENCE.md §11.1), so not here yet: the league pack and default profile, the defaults
// for each type (signals, grace), the Congress scale defaults (S6), and Shared device (S8).
// Step S3 adds ranksDueMin (1 to 60 minutes) and recentEvents (up to 5 public event ids, for the picker).
// Step S4 adds drawGapMin (the F2 draw gap, 6, 7, 10 or 12 minutes).
import { buildBackup, parseBackup } from '../../core/store.js';
import { editDefaults } from './edit-options.js';
import { normalizePreferences, cleanPreferenceText as roomPriorities } from '../../core/ai-preferences.js';
import { PREFIX, ROOMS_KEY, SETTINGS_KEY, DAYS_KEY, CARDS_KEY, DEVICE_ONLY_KEYS } from './store.js';
import { KEYS_KEY } from './ai-key.js';
import { migrateRooms, migrateSettings, migrateDays, migrateCards, RANKS_DUE_DEFAULT } from './migrate.js';
import { backupDue } from '../../core/keep-data.js';
import { CONGRESS_KEY, congressToday, chamberSessions, sessionOnDay } from '../congress/store.js';
import { handedIn } from '../congress/chamber.js';

// The F2 draw gaps in minutes (step S4, EXPERIENCE.md §3) and the gap of a settings record. NSDA High School Unified
// Manual 2026-27: Extemp draws about every 7 minutes, Extemp Commentary every 6, and Extemp with cross-ex every 12;
// some tournaments use 10. Tournaments differ, so the judge picks. An unknown value reads as 7, the migration default
// (migrate.js SETTINGS_DEFAULTS).
export const DRAW_GAPS = Object.freeze([6, 7, 10, 12]);
export const DRAW_GAP_DEFAULT = 7;
export const drawGapOf = (settings) => (settings && DRAW_GAPS.includes(settings.drawGapMin) ? settings.drawGapMin : DRAW_GAP_DEFAULT);

// The app name in a backup file. A file with another name (a Tabula Debate backup) is refused.
export const BACKUP_APP = 'tabula-events';
// The app name debate writes in its own backup files (core/store.js buildBackup's default).
const DEBATE_APP = 'tabula';

// Judge is the only mode. There is no Mode control; withSetting refuses any other value, and the read-time migration
// (migrate.js) reads an old saved Coach or Student as Judge.
export const MODES = Object.freeze([{ id: 'judge', label: 'Judge' }]);
export const THEMES = Object.freeze([
  { id: 'system', label: 'Match this device' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]);

export const RANKS_DUE_MAX = 60;
export const RECENT_MAX = 5;
// A good ranks-due value: a whole number of minutes from 1 to 60.
export const validRanksDue = (v) => Number.isInteger(v) && v >= 1 && v <= RANKS_DUE_MAX;
// The ranks-due minutes to use: the setting when it is good, else 10 (a bad value from an old backup never breaks
// the countdown).
export function ranksDueMinOf(settings) {
  const v = migrateSettings(settings).ranksDueMin;
  return validRanksDue(v) ? v : RANKS_DUE_DEFAULT;
}
// The recent events with one more at the front (no doubles, at most 5).
export const withRecentEvent = (settings, eventId) => {
  const s = migrateSettings(settings);
  const old = Array.isArray(s.recentEvents) ? s.recentEvents.filter((x) => typeof x === 'string' && x !== eventId) : [];
  return withSetting(s, 'recentEvents', [eventId].concat(old).slice(0, RECENT_MAX));
};

// The timer switches (timer-cue-view.js): Vibrate at signals and Big digits. Booleans; missing means off.
export const TIMER_VIBRATE_KEY = 'timerVibrate';
export const TIMER_BIG_KEY = 'timerBig';

// The single-key switch (the keyboard sheet, help-menu.js): off turns off every one-key shortcut (WCAG 2.1.4).
// Boolean; missing reads as on.
export const SINGLE_KEYS_KEY = 'singleKeys';
export const singleKeysOn = (settings) => migrateSettings(settings)[SINGLE_KEYS_KEY] !== false;

// The sentence starters under the comment box (the comment kit, kit-view.js): 'open' (always open) or 'focus' (open
// when the judge taps the comment box, the default). An unknown value reads as the default.
export const STARTERS_KEY = 'commentStarters';
export const STARTERS_CHOICES = Object.freeze([
  { id: 'open', label: 'Always open' },
  { id: 'focus', label: 'Open when I tap the comment box' },
]);
export const startersModeOf = (settings) => (migrateSettings(settings)[STARTERS_KEY] === 'open' ? 'open' : 'focus');

// The settings with one change. A value that is not on the list is refused (the settings come back unchanged), so a
// bad value from the page can never be saved.
export function withSetting(settings, key, value) {
  const s = migrateSettings(settings);
  if (key === 'roomJudging') return Object.assign({}, s, { roomJudging: { priorities: roomPriorities(value?.priorities) } });
  if (key === 'feedbackEdit') return Object.assign({}, s, { feedbackEdit: editDefaults(value) });
  if (key === 'aiPreferences') return Object.assign({}, s, { aiPreferences: normalizePreferences(value) });
  if (key === 'mode' && !MODES.some((m) => m.id === value)) return s;
  if (key === 'theme' && !THEMES.some((t) => t.id === value)) return s;
  // showModeMenu is retired: still accepted so old backups load, but nothing reads it and no page shows a mode menu.
  if (key === 'showModeMenu' && typeof value !== 'boolean') return s;
  if (key === 'ranksDueMin' && !validRanksDue(value)) return s;
  if (key === 'recentEvents' && !(Array.isArray(value) && value.length <= RECENT_MAX && value.every((x) => typeof x === 'string' && /^[a-z0-9-]{1,20}$/.test(x)))) return s;
  if (key === 'drawGapMin' && !DRAW_GAPS.includes(value)) return s;
  if ((key === TIMER_VIBRATE_KEY || key === TIMER_BIG_KEY || key === SINGLE_KEYS_KEY) && typeof value !== 'boolean') return s;
  if (key === STARTERS_KEY && !STARTERS_CHOICES.some((c) => c.id === value)) return s;
  if (!['mode', 'theme', 'showModeMenu', 'ranksDueMin', 'recentEvents', 'drawGapMin', TIMER_VIBRATE_KEY, TIMER_BIG_KEY, SINGLE_KEYS_KEY, STARTERS_KEY].includes(key)) return s;
  return Object.assign({}, s, { [key]: Array.isArray(value) ? value.slice() : value });
}

// ---------- the backup file ----------
// saved: { name: rawString } for every tabulaEvents.* value (store.snapshot(PREFIX)). The AI key stays out unless
// includeKeys: a backup file is easy to share by mistake.
// release: the release id of the page that made the file (releaseId below), so a problem with a backup can be traced
// to the version that wrote it. It is left out when not known; readBackup never needs it (older files have none).
// The assigned-round keys (store.js DEVICE_ONLY_KEYS) never go in a backup, even with includeKeys: they belong to this device.
// Assigned rounds (rooms with assigned) never go in a backup either: they leave the device only to the organiser.
const withoutAssigned = (raw) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? JSON.stringify(v.filter((r) => !(r && (r.assigned || r.teamRound)))) : raw; } catch { return raw; } };
const onlyAssigned = (raw) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((r) => r && (r.assigned || r.teamRound)) : []; } catch { return []; } };
// The ballot cards of team rounds (round-code.js) stay out too: a card with no room would come back on its own.
const withoutTeamCards = (raw, rooms) => { try { const ids = new Set(JSON.parse(rooms || '[]').filter((r) => r && r.teamRound).map((r) => r.id)); const v = JSON.parse(raw); return Array.isArray(v) && ids.size ? JSON.stringify(v.filter((c) => !(c && ids.has(c.roundId)))) : raw; } catch { return raw; } };
export const makeBackup = (saved, { includeKeys = false, now, release } = {}) =>
  buildBackup(Object.fromEntries(Object.entries(saved || {}).filter(([k]) => !DEVICE_ONLY_KEYS.includes(k)).map(([k, v]) => [k, k === ROOMS_KEY ? withoutAssigned(v) : k === CARDS_KEY ? withoutTeamCards(v, (saved || {})[ROOMS_KEY]) : v])), { prefix: PREFIX, app: BACKUP_APP, secretKeys: [KEYS_KEY], includeSecrets: includeKeys, now,
    extra: typeof release === 'string' && release ? { release } : {} });

// The file name for a backup made at an ISO time.
export const backupName = (iso) => 'tabula-speech-events-backup-' + String(iso || '').slice(0, 10) + '.json';

const parseJson = (raw) => { try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; } };

// Read a backup file and say plainly what is wrong with it. Returns { storage, exportedAt, includesKeys, rounds }.
// The rounds and settings in it go through the read-time migration, so an old backup restores in today's shape with
// no change to what it held. A Tabula Debate backup is refused by name, so the judge knows where to open it.
export function readBackup(text) {
  const head = parseJson(text);
  if (head.ok && head.value && head.value.kind === 'backup' && head.value.app === DEBATE_APP) {
    throw new Error('This is a Tabula Debate backup. Restore it in Tabula Debate, not here.');
  }
  if (head.ok && head.value && head.value.kind === 'backup' && head.value.app !== BACKUP_APP) {
    throw new Error('This backup is from another app. Speech Events can restore only its own backups.');
  }
  const b = parseBackup(text, { prefix: PREFIX, app: BACKUP_APP });
  const storage = Object.assign({}, b.storage);
  let rounds = 0;
  if (ROOMS_KEY in storage) {
    const r = parseJson(storage[ROOMS_KEY]);
    if (!r.ok || !Array.isArray(r.value)) throw new Error('The rounds in this backup are damaged, so nothing was restored.');
    const list = migrateRooms(r.value);
    rounds = list.length;
    storage[ROOMS_KEY] = JSON.stringify(list);
  }
  // Step S3: days and cards come back in today's shape too. A list that is damaged is refused, like the rounds.
  for (const [key, mig, what] of [[DAYS_KEY, migrateDays, 'days'], [CARDS_KEY, migrateCards, 'ballot cards']]) {
    if (!(key in storage)) continue;
    const r = parseJson(storage[key]);
    if (!r.ok || !Array.isArray(r.value)) throw new Error('The ' + what + ' in this backup are damaged, so nothing was restored.');
    storage[key] = JSON.stringify(mig(r.value));
  }
  if (CONGRESS_KEY in storage) {
    const saved = parseJson(storage[CONGRESS_KEY]);
    const c = saved.value;
    if (!saved.ok || !c || typeof c !== 'object' || Array.isArray(c)
      || ('chambers' in c && !Array.isArray(c.chambers)) || ('sessions' in c && !Array.isArray(c.sessions))) {
      throw new Error('The Congress data in this backup is damaged, so nothing was restored.');
    }
  }
  if (SETTINGS_KEY in storage) {
    const s = parseJson(storage[SETTINGS_KEY]);
    storage[SETTINGS_KEY] = JSON.stringify(migrateSettings(s.ok ? s.value : {}));
  }
  const release = typeof b.file.release === 'string' && RELEASE_TEXT.test(b.file.release) ? b.file.release : '';
  return { storage, exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '', includesKeys: b.includesKeys, rounds, release };
}

// What restore writes: the backup's values. A backup made without the AI key keeps the key this device has now, so
// restoring never signs the judge out of their AI by surprise. current: store.snapshot(PREFIX).
export function restoreItems(current, backup) {
  const items = Object.assign({}, backup.storage);
  // A file can say it includes keys and still hold none (the key lived only in this tab). Keep the device's key then too.
  const hasKey = backup.includesKeys && typeof items[KEYS_KEY] === 'string';
  if (!hasKey && current && typeof current[KEYS_KEY] === 'string') items[KEYS_KEY] = current[KEYS_KEY];
  // The assigned-round keys are the device's own: a file never sets them, and the device keeps what it has.
  for (const k of DEVICE_ONLY_KEYS) { delete items[k]; if (current && typeof current[k] === 'string') items[k] = current[k]; }
  // Assigned rooms: none from the file; the device keeps its own.
  if (typeof items[ROOMS_KEY] === 'string' || (current && typeof current[ROOMS_KEY] === 'string')) {
    const mine = onlyAssigned(current && current[ROOMS_KEY]);
    let fromFile = [];
    try { const v = JSON.parse(items[ROOMS_KEY] || '[]'); fromFile = Array.isArray(v) ? v.filter((r) => !(r && (r.assigned || r.teamRound))) : []; } catch { fromFile = []; }
    if (typeof items[ROOMS_KEY] === 'string' || mine.length) items[ROOMS_KEY] = JSON.stringify([...fromFile, ...mine]);
    // The ballot cards of the device's own team rounds stay too (a backup never holds them; round-code.js).
    const teamIds = new Set(mine.filter((r) => r.teamRound).map((r) => r.id));
    if (teamIds.size) { const list = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
      items[CARDS_KEY] = JSON.stringify([...list(items[CARDS_KEY]).filter((c) => !(c && teamIds.has(c.roundId))), ...list(current && current[CARDS_KEY]).filter((c) => c && teamIds.has(c.roundId))]); }
  }
  return items;
}

// ---------- data safety ----------
// The Settings line for storageKept's answer (store.js). installed: the page runs as an installed app (Safari keeps an
// installed app's data even when the browser says 'may-clear').
export function keptText(state, installed) {
  if (state === 'kept') return 'This browser keeps your rounds.';
  if (installed) return 'The app is installed, so this browser keeps your rounds longer. A backup is still the safest copy.';
  return 'This browser may clear your rounds if you do not open the app for a while. Install it or download a backup.';
}

// The latest time any round, ballot card or Congress record changed (ms), or 0 when there are none. Rounds carry
// updatedAt; a card changes when it is made, submitted or cancelled. congress (optional): the migrated Congress value;
// every time stamp in it counts (a name ending in "At": createdAt, startedAt, copiedAt, submittedAt, statusAt ...).
export function lastChangeAt(rounds, cards, congress) {
  let t = 0;
  const take = (v) => { if (Number.isFinite(v) && v > t) t = v; };
  for (const r of Array.isArray(rounds) ? rounds : []) if (r && typeof r === 'object') { take(r.createdAt); take(r.updatedAt); }
  for (const c of Array.isArray(cards) ? cards : []) if (c && typeof c === 'object') { take(c.createdAt); take(c.submittedAt); take(c.cancelledAt); }
  const walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 4) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
    for (const k of Object.keys(x)) { if (/At$/.test(k)) take(x[k]); else walk(x[k], depth + 1); }
  };
  if (congress && typeof congress === 'object') { walk(congress.chambers, 0); walk(congress.sessions, 0); }
  return t;
}

// Today's Congress chambers (congress/store.js congressToday), each with open: true while the chamber still has work
// today. A chamber is done for the day once it has a session today and every session today is handed in (ranks copied
// or marked submitted). A chamber made today with no session yet is still open. state: the migrated Congress value.
// A session counts for today when any of its times falls today (congress/store.js sessionOnDay), the same test
// congressToday uses, so a session started yesterday and handed in today counts as today's.
export function congressDay(state, now) {
  return congressToday(state, now).map((c) => {
    const todays = chamberSessions(state, c.id).filter((x) => sessionOnDay(x, now));
    return Object.assign({}, c, { open: !todays.length || todays.some((x) => !handedIn(x)) });
  });
}

// Is the judging day over? Today has ballots or Congress chambers; no ballot is still to judge (Now or Later today);
// the judge is not on standby for another ballot; and every Congress chamber today is done (open: false; a chamber
// without that flag counts as still open). A Congress-only day is over once its sessions are handed in.
// v: { model (cards.js mydayModel), chambers ([{ id, label, open }], congressDay) }.
export function eventsDayOver(v) {
  const o = v || {};
  const m = o.model && typeof o.model === 'object' ? o.model : null;
  const items = m && Array.isArray(m.items) ? m.items : [];
  const chambers = Array.isArray(o.chambers) ? o.chambers : [];
  if (!items.length && !chambers.length) return false;
  if (m && m.standby) return false;
  if (items.length) {
    if (!Array.isArray(m.sections)) return false;
    const left = m.sections.filter((s) => s.id === 'now' || s.id === 'later').reduce((n, s) => n + s.items.length, 0);
    if (left) return false;
  }
  return !chambers.some((c) => !c || c.open !== false);
}

// Does My day show the "download a backup" reminder? When the judging day is over (eventsDayOver) and something
// changed since the last backup (core/keep-data.js backupDue).
// v: { model, chambers (congressDay), lastChange (lastChangeAt), lastBackupAt (ms or null), dismissedAt (the
// lastChange value the judge said "Not now" to, or null) }.
export function backupReminderDue(v) {
  const o = v || {};
  return backupDue({ dayOver: eventsDayOver(o), lastChange: o.lastChange, lastBackupAt: o.lastBackupAt, dismissedAt: o.dismissedAt });
}

// What "Clear this device" removes, for the confirm dialog: every saved value under tabulaEvents.*, in plain words.
export const CLEAR_WHAT = 'every round, ballot card, comment, Congress session, practice run, piece and setting in Speech Events on this browser, and your AI key if you saved one here.';

// ---------- release id and feedback ----------
// The service worker's cache is named 'tabula-events-' + the release hash (events/sw.js, events/sw-files.js).
const CACHE_NAME = /^tabula-events-([0-9a-f]{7,})$/;
const DAY = /^\d{4}-\d{2}-\d{2}/;
// What a release id can look like (releaseId's output). Anything else is not treated as one.
const RELEASE_TEXT = /^[0-9a-z +-]{1,40}$/;

// A short, readable name for the release this page runs. v: { version (the build's { sha, builtAt } from release.js,
// or null/empty in the repo copy), cacheName (the worker's cache name, or null) }.
//   built page:         the first 7 characters of the commit and the build day, e.g. "1a2b3c4 2026-11-25".
//   repo copy (empty):  the worker's release hash, e.g. "offline 387a7ee".
//   neither:            "unknown".
export function releaseId(v) {
  const o = v || {};
  const ver = o.version && typeof o.version === 'object' ? o.version : null;
  const sha = ver && typeof ver.sha === 'string' && /^[0-9a-f]{7,40}(-dirty)?$/.test(ver.sha) ? ver.sha : '';
  const day = ver && typeof ver.builtAt === 'string' && DAY.test(ver.builtAt) ? ver.builtAt.slice(0, 10) : '';
  if (sha || day) return [sha ? sha.slice(0, 7) + (sha.endsWith('-dirty') ? '+' : '') : 'build', day].filter(Boolean).join(' ');
  const m = typeof o.cacheName === 'string' && CACHE_NAME.exec(o.cacheName);
  return m ? 'offline ' + m[1].slice(0, 7) : 'unknown';
}

// The device and browser family from a user agent string, in a few fixed words (e.g. "iPhone Safari"). Only words
// from these lists come out, never the raw string, so nothing else about the device goes into an email.
export function browserFamily(ua) {
  const s = typeof ua === 'string' ? ua : '';
  const device = /iPhone|iPod/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android'
    : /CrOS/.test(s) ? 'Chromebook' : /Macintosh|Mac OS X/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows'
      : /Linux/.test(s) ? 'Linux' : '';
  const browser = /EdgiOS|Edg(e|A)?\//.test(s) ? 'Edge' : /FxiOS|Firefox\//.test(s) ? 'Firefox'
    : /SamsungBrowser\//.test(s) ? 'Samsung Internet' : /CriOS|Chrome\/|Chromium\//.test(s) ? 'Chrome'
      : /Safari\//.test(s) ? 'Safari' : '';
  return [device, browser].filter(Boolean).join(' ') || 'Unknown browser';
}

export const FEEDBACK_TO = 'support@tabulaspeech.com';
export const FEEDBACK_SUBJECT = 'Speech Events feedback';
export const KNOWN_ISSUES_URL = 'https://tabulaforensics.com/known-issues/';

// The "Send feedback" email link. It takes only the release id and the user agent: no rounds, names or settings can
// reach it. The body starts with blank lines for the judge's words, then the reminder, the release and the browser.
// Nothing is sent: the judge's own email app opens and the judge decides.
export function feedbackMailto(v) {
  const o = v || {};
  const release = typeof o.release === 'string' && RELEASE_TEXT.test(o.release) ? o.release : 'unknown';
  const body = ['', '', '', '', 'Please do not include student names.', 'Release: ' + release, 'Browser: ' + browserFamily(o.ua)].join('\n');
  return 'mailto:' + FEEDBACK_TO + '?subject=' + encodeURIComponent(FEEDBACK_SUBJECT) + '&body=' + encodeURIComponent(body);
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).settings = Object.freeze({ keptText, lastChangeAt, congressDay, eventsDayOver, backupReminderDue, CLEAR_WHAT, BACKUP_APP, MODES, THEMES, RANKS_DUE_MAX, RECENT_MAX, DRAW_GAPS, DRAW_GAP_DEFAULT, drawGapOf, STARTERS_KEY, STARTERS_CHOICES, startersModeOf, validRanksDue, ranksDueMinOf, withRecentEvent, withSetting,
  makeBackup, backupName, readBackup, restoreItems, releaseId, browserFamily, feedbackMailto, FEEDBACK_TO, FEEDBACK_SUBJECT, KNOWN_ISSUES_URL });
