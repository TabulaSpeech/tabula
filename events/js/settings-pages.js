// Speech Events Settings: the root page and the parts every sub-page shares (#/settings and #/settings/<page>).
// Pure: HTML text only, no DOM, no storage, no clock (the caller passes now). settings-screen.js draws the pages and
// handles the changes.
//   #/settings          Theme, then one card with a row for each sub-page (a live grey value and a chevron)
//   #/settings/timer    Timer and signals      #/settings/rounds   Your rounds
//   #/settings/ai       AI                     #/settings/about    About and help
// The root holds no risky action; those sit last on Your rounds, under "Careful".
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { THEMES, ranksDueMinOf, TIMER_VIBRATE_KEY, TIMER_BIG_KEY } from './settings.js';

// The sub-pages in the order the root lists them, with the title each page shows as its H1.
export const SETTINGS_PAGES = Object.freeze([
  Object.freeze({ id: 'timer', title: 'Timer and signals' }),
  Object.freeze({ id: 'rounds', title: 'Your rounds' }),
  Object.freeze({ id: 'ai', title: 'AI' }),
  Object.freeze({ id: 'about', title: 'About and help' }),
]);
export const settingsPage = (id) => SETTINGS_PAGES.find((p) => p.id === id) || null;

// The shared switch: a checkbox with role="switch", so a screen reader says "on" or "off". The whole row is the
// label, so a tap anywhere on it flips the switch. help: one grey line under the label line (optional).
export const switchHtml = (id, on, label, help) => `<div class="set-item"><label class="set-line switch-row" for="${esc(id)}"><span class="set-label">${esc(label)}</span><input type="checkbox" class="switch" role="switch" id="${esc(id)}"${on ? ' checked' : ''}${help ? ` aria-describedby="${esc(id)}-help"` : ''}></label>${help ? `<p class="field-help" id="${esc(id)}-help">${esc(help)}</p>` : ''}</div>`;

// A segmented choice (solid selected cell): radios inside .seg. list: [{ id, label }].
export const segHtml = (name, list, picked) => `<span class="seg">${list.map((x) => `<label class="seg-opt"><input type="radio" name="${esc(name)}" value="${esc(x.id)}"${x.id === picked ? ' checked' : ''}><span>${esc(x.label)}</span></label>`).join('')}</span>`;

// A sub-page row: the label and its control on one line, then at most one grey help line, then anything more the row
// holds (a result panel). label, control, help and more are HTML text; attrs: more attributes for the row (class goes
// in cls).
export const lineHtml = (label, control) => `<div class="set-line">${label}${control}</div>`;
export const itemHtml = (label, control, help, opts) => {
  const o = opts || {};
  return `<div class="set-item${o.cls ? ' ' + o.cls : ''}"${o.attrs ? ' ' + o.attrs : ''}>${lineHtml(label, control)}${help ? `<p class="field-help">${help}</p>` : ''}${o.more || ''}</div>`;
};

// The head of a sub-page: "< Settings", the H1 and an optional intro sentence.
export function subHeadHtml(id, intro) {
  const p = settingsPage(id);
  return `<div class="screen-head"><a class="b quiet back" href="#/settings" id="set-back">${icon('chevron-left')}Settings</a><h1 id="screen-title" tabindex="-1">${esc(p ? p.title : 'Settings')}</h1></div>${intro ? `<p class="set-intro">${esc(intro)}</p>` : ''}`;
}

// ---------- the grey values on the root ----------
const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Vibrate off · Ranks due 10 min". vib: the browser can vibrate (else the Big digits switch stands in). */
export function timerValue(settings, vib) {
  const s = settings || {};
  const sw = vib ? 'Vibrate ' + (s[TIMER_VIBRATE_KEY] === true ? 'on' : 'off') : 'Big digits ' + (s[TIMER_BIG_KEY] === true ? 'on' : 'off');
  return sw + ' · Ranks due ' + ranksDueMinOf(s) + ' min';
}

/** "Backed up 3 days ago", or "No backup yet". Neutral words: the root never warns. at: the last backup time. */
export function backupValue(at, now) {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return 'No backup yet';
  const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(at)) / DAY));
  if (days === 0) return 'Backed up today';
  if (days === 1) return 'Backed up yesterday';
  return 'Backed up ' + days + ' days ago';
}

/** "Connected" or "Off". ai: { connected }. */
export const aiValue = (ai) => (ai && ai.connected ? 'Connected' : 'Off');

// ---------- the root page ----------
const rowHtml = (id, value) => {
  const p = settingsPage(id);
  return `<a class="set-link" href="#/settings/${id}" id="set-go-${id}"><span class="set-link-label">${esc(p.title)}</span><span class="set-link-value" id="set-v-${id}">${esc(value)}</span>${icon('chevron-right', 20)}</a>`;
};

/**
 * The root page as HTML text. v: { theme, timer (timerValue), rounds (backupValue), ai (aiValue, or null when AI
 * setup is not allowed: the row is left out), about (the release id) }.
 */
export function settingsRootHtml(v) {
  const rows = [rowHtml('timer', v.timer), rowHtml('rounds', v.rounds)];
  if (v.ai) rows.push(rowHtml('ai', v.ai));
  rows.push(rowHtml('about', v.about));
  return `<div class="screen-head"><h1 id="screen-title" tabindex="-1">Settings</h1></div>
  <div class="set-root">
  <fieldset class="set-theme"><legend class="set-label">Theme</legend>${segHtml('set-theme', THEMES, v.theme || 'system')}</fieldset>
  <nav class="set-card" aria-label="Settings pages">${rows.join('')}</nav>
  </div>`;
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).settingsPages = Object.freeze({ SETTINGS_PAGES, settingsPage, switchHtml, segHtml, lineHtml, itemHtml, subHeadHtml, timerValue, backupValue, aiValue, settingsRootHtml });
