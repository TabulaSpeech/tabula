// The hand-off card: a quiet link from one Tabula app to the other, for a judge who judges both kinds of rounds at one
// tournament and opened the wrong app. The same words, icon and shape in both apps; each app gives only its own list
// of the other app's events (events/js/handoff.js, js/formatsetup.js).
// The link carries no data: a fixed address (live, or test on a test host) with no query and no hash, and no referrer. Nothing is fetched here.
// Generic words only (core-words.test.mjs). Styles: core/handoff.css.
import { escapeHtml as esc } from './sheets.js';

// The two apps a card can point to: the name on the card, the fixed address, and the word for their events.
export const HANDOFF_APPS = Object.freeze({
  debate: Object.freeze({ name: 'Tabula Debate', href: 'https://debate.tabulaspeech.com/', kind: 'debate events', one: 'debate event' }),
  events: Object.freeze({ name: 'Speech Events', href: 'https://events.tabulaspeech.com/', kind: 'speech events', one: 'speech event' }),
});

// The test hosts: a judge on one test host stays on the other app's test host, because the live host may not have the
// change yet. Every other host (live, localhost, unknown) gets the live address of HANDOFF_APPS.
export const HANDOFF_TEST_HOSTS = Object.freeze({
  'events.tabulaspeech.dev': Object.freeze({ debate: 'https://debate.tabulaspeech.dev/' }),
  'debate.tabulaspeech.dev': Object.freeze({ events: 'https://events.tabulaspeech.dev/' }),
});

// The address a card links to, from the host the page runs on (location.hostname). A fixed map, never built from the
// host text, so it carries no data.
export function handoffHref(app, host) {
  const a = HANDOFF_APPS[app];
  if (!a) throw new Error('Unknown hand-off app');
  const test = Object.prototype.hasOwnProperty.call(HANDOFF_TEST_HOSTS, host) ? HANDOFF_TEST_HOSTS[host] : null;
  return (test && test[app]) || a.href;
}

// The most names the card's line shows. A longer list shows the first few, then "and other <kind>".
export const HANDOFF_NAMES_MAX = 5;

// The card's second line: "For A, B and C." Doubles are dropped. More than HANDOFF_NAMES_MAX names show the first
// HANDOFF_NAMES_MAX - 1, then "and other <kind>".
export function handoffLine(app, names) {
  const a = HANDOFF_APPS[app];
  if (!a) throw new Error('Unknown hand-off app');
  const list = [...new Set((names || []).map((n) => String(n).trim()).filter(Boolean))];
  if (!list.length) return 'For ' + a.kind + '.';
  if (list.length > HANDOFF_NAMES_MAX) return 'For ' + list.slice(0, HANDOFF_NAMES_MAX - 1).join(', ') + ' and other ' + a.kind + '.';
  return 'For ' + (list.length === 1 ? list[0] : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]) + '.';
}

// The quiet line's question: "Judging A, B, C or another speech event?" (the first 3 names, no doubles).
export function handoffAsk(app, names) {
  const a = HANDOFF_APPS[app];
  if (!a) throw new Error('Unknown hand-off app');
  const list = [...new Set((names || []).map((n) => String(n).trim()).filter(Boolean))].slice(0, 3);
  return 'Judging ' + (list.length ? list.join(', ') + ' or another ' : 'a ') + a.one + '?';
}

// The icon: Lucide "arrow-up-right", drawn in currentColor with the 1.5 px stroke of the app icon sets. It sits next to
// words only. The shape is Lucide's (https://lucide.dev), ISC License: Copyright (c) for portions of Lucide are held by
// Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors
// 2022. Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
// granted, provided that the above copyright notice and this permission notice appear in all copies.
const ARROW = '<svg class="handoff-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>';

// The card as HTML text. One link: the title, one line of event names, and the icon. It opens in a new tab, so the
// round open in this app stays as it is; noreferrer sends no address along.
// opts.host: the host the page runs on (handoffHref). opts.quiet: one small line of text with the same link words and icon, and no card box, for a place on an app's main
// path where a card would add clutter.
export function handoffHtml(app, names, opts = {}) {
  const a = HANDOFF_APPS[app];
  if (!a) throw new Error('Unknown hand-off app');
  const href = handoffHref(app, opts.host);
  if (opts.quiet) {
    return `<p class="handoff-quiet">${esc(handoffAsk(app, names))} `
      + `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Judge this round in ${esc(a.name)}${ARROW}`
      + '<span class="sr-only"> (opens a new tab)</span></a></p>';
  }
  return `<a class="handoff" href="${esc(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">`
    + `<span class="handoff-text"><span class="handoff-title">Judge this round in ${esc(a.name)}</span>`
    + `<span class="handoff-line">${esc(handoffLine(app, names))}</span></span>${ARROW}`
    + '<span class="sr-only"> (opens a new tab)</span></a>';
}

(globalThis.TabulaCore = globalThis.TabulaCore || {}).handoff = Object.freeze({ HANDOFF_APPS, HANDOFF_TEST_HOSTS, HANDOFF_NAMES_MAX, handoffHref, handoffLine, handoffAsk, handoffHtml });
