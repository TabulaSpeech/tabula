// Tabula Speech Events: the app's store (step E1). It is kept to the tabulaEvents.* keys (core/store.js refuses any
// other name), so it can never read or write a judge's debate data. A failed save shows one warning toast.
// Every events/js file is an ES module with named exports; only app.js boots the page and imports the screens.
import { createStore } from '../../core/store.js';
import { createDataJournal } from './data-journal.js';
import { eventsWriter } from './writer.js';
import { storageKept as coreStorageKept, askToKeepOnce as coreAskToKeepOnce } from '../../core/keep-data.js';

export const PREFIX = 'tabulaEvents.';
export const ROOMS_KEY = PREFIX + 'rooms.v1';
export const SETTINGS_KEY = PREFIX + 'settings.v1'; // also named on the theme script tag in index.html
// Step S3 (EXPERIENCE.md §8.3): the judge's days and ballot cards (events/js/cards.js).
export const DAYS_KEY = PREFIX + 'days.v1';
export const CARDS_KEY = PREFIX + 'cards.v1';
// Data safety: when this device last downloaded a backup (a time in ms, nothing else), and when the app last asked the
// browser to keep its saved data (navigator.storage.persist), so it asks once, not on every round.
export const BACKUP_AT_KEY = PREFIX + 'backupAt.v1';
export const PERSIST_ASKED_KEY = PREFIX + 'persistAsked.v1';
// Assigned rounds (events/js/assigned.js): the device token (a secret), the outbox and the meet. They belong to this
// device: never in a backup file, and a restore keeps the device's own (settings.js makeBackup, restoreItems), so a
// restore can neither sign the judge out nor bring back an older ballot.
export const ASSIGNED_DEVICE_KEY = PREFIX + 'assignedDevice.v1';
export const ASSIGNED_OUTBOX_KEY = PREFIX + 'assignedOutbox.v1';
export const ASSIGNED_MEET_KEY = PREFIX + 'assignedMeet.v1';
export const ASSIGNED_ACCEPTED_KEY = PREFIX + 'assignedAccepted.v1'; // { [meetId]: the statement version accepted here }
export const ASSIGNED_MEETS_KEY = PREFIX + 'assignedMeets.v1'; // core/assigned.js: each meet's end and the rounds already gone
export const ASSIGNED_PUSH_KEY = PREFIX + 'assignedPush.v1'; // core/assigned.js createPushQueue: registration intents only
export const ASSIGNED_HIDDEN_KEY = PREFIX + 'assignedHidden.v1'; // core/assigned.js createHideState
export const ASSIGNED_SESSION_KEY = PREFIX + 'assignedSession.v1'; // { mark }: the signed-in state last seen (a hash of account_mark)
export const ASSIGNED_OPEN_KEY = PREFIX + 'assignedOpen.v1'; // { open, at }: does the server have assigned rounds, and when this device asked
export const ASSIGNED_LISTED_KEY = PREFIX + 'assignedListed.v1'; // the meets GET /meets lists for the signed-in account
export const ROUND_CODES_KEY = PREFIX + 'roundCodes.v1'; // events/js/round-code.js: { [roomId]: { code, uncertain }, '@mark': the last session mark }, device only
export const DEVICE_ONLY_KEYS = Object.freeze([ASSIGNED_DEVICE_KEY, ASSIGNED_OUTBOX_KEY, ASSIGNED_MEET_KEY, ASSIGNED_ACCEPTED_KEY, ASSIGNED_MEETS_KEY,
  ASSIGNED_PUSH_KEY, ASSIGNED_HIDDEN_KEY, ASSIGNED_SESSION_KEY, ASSIGNED_LISTED_KEY, ASSIGNED_OPEN_KEY, ROUND_CODES_KEY]);
// The keys that hold a judge's work. The first good save of one of them is the moment to ask the browser to keep the
// data: by then there is something worth keeping, and the page has finished loading.
const WORK_KEYS = Object.freeze([ROOMS_KEY, CARDS_KEY, PREFIX + 'congress.v1']);

// ---------- keeping the data (navigator.storage.persist) ----------
// The rules are shared with Tabula Debate (core/keep-data.js). These two stay here so every events file keeps its import.

/** Does this browser keep the saved data? Resolves to 'kept', 'may-clear' or 'unknown' (no API, or it failed). */
export const storageKept = (nav = globalThis.navigator) => coreStorageKept(nav);

/**
 * Ask the browser once to keep the saved data. store: the events store; now(): the clock. The ask is saved under
 * PERSIST_ASKED_KEY. Resolves to 'kept', 'may-clear', 'unknown', or 'asked-before'.
 */
export const askToKeepOnce = (store, now, nav = globalThis.navigator) => coreAskToKeepOnce(store, PERSIST_ASKED_KEY, now, nav);

// The store for this page. ui: the page's core/ui.js parts, for the warning toast.
// opts: { nav (navigator, for tests), now (the clock) }. The first good save of a judge's work asks the browser to keep
// the data (askToKeepOnce); the answer shows in Settings, not as a pop-up.
export function createEventsStore(ui, storage, opts = {}) {
  let warned = false;
  let asking = false;
  const now = opts.now || (() => Date.now());
  const writer = opts.writer || eventsWriter;
  const journal = createDataJournal(() => storage || globalThis.localStorage, undefined, writer);
  const inner = createStore({
    prefixes: [PREFIX],
    storage,
    onSaved: () => { if (warned) { warned = false; ui.dismissToast('storage'); } },
    onFail: () => { if (!warned) { warned = true; ui.toast('This browser is not saving. Keep this tab open until you copy your ballot.', { kind: 'error', key: 'storage' }); } },
  });
  const api = Object.assign({}, inner, {
    journal, writer,
    get(key, fallback) { journal.assertReady(); return inner.get(key, fallback); },
    snapshot(prefix) {
      if (prefix !== PREFIX) throw new Error('This store does not own that prefix.');
      return journal.snapshot();
    },
    replaceAll(prefix, items) {
      if (prefix !== PREFIX) throw new Error('This store does not own that prefix.');
      return journal.write(items);
    },
    del(key) {
      if (journal.state().blocked) return false;
      inner.del(key); return true;
    },
    set(k, v) {
      if (journal.state().blocked) {
        ui.toast('Device data needs recovery before another change. Open Settings to recover it.', { kind: 'error', key: 'storage' });
        return false;
      }
      const ok = inner.set(k, v);
      if (ok && !globalThis.TabulaDemo && !asking && WORK_KEYS.includes(k)) {
        asking = true;
        askToKeepOnce(api, now, 'nav' in opts ? opts.nav : globalThis.navigator).catch(() => {});
      }
      return ok;
    },
  });
  return Object.freeze(api);
}
