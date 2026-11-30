// The hand-off to Tabula Debate in the event picker (#/pick). A debate round belongs in Tabula Debate, so when the judge
// searches for a debate event, a card on top of the results points there. Any other search, or none, shows no card.
// The card and its words are shared (core/handoff.js). Pure but for mountDebateHandoff, which adds the card to the
// list the picker just drew.
// Congress is not on the list: Congressional Debate is judged here, in Speech Events (picker-screen.js).
import { handoffHtml } from '../../core/handoff.js';

// The search as one plain string: lower case, words split at anything that is not a letter or digit, one space between
// words ("L.D." gives "l d", "Cross-Ex" gives "cross ex").
export const searchText = (text) => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');

// True when the search names an event. It matches a whole name or alias, or the start of a name (3 letters or more)
// that goes past the name's first word: "pol" finds "policy" and "world s" finds "world schools", but "world",
// "public" or "question" alone (words that speech events use too) find nothing. Aliases match only whole. A trailing
// "debate" is ignored, so "LD debate" finds "ld". names, aliases: plain strings (searchText).
export function searchMatch(query, names, aliases = []) {
  let q = searchText(query);
  if (/ (debate|debates|debating)$/.test(q)) q = q.replace(/ \w+$/, '');
  if (!q) return false;
  if ((names || []).includes(q) || aliases.includes(q)) return true;
  return (names || []).some((p) => {
    const first = p.split(' ')[0];
    return q.length >= 3 && p.startsWith(q) && (p === first || q.length > first.length);
  });
}

// The debate events judged in Tabula Debate: the name on the card, then the other names a judge may type.
export const DEBATE_EVENTS = Object.freeze([
  Object.freeze({ name: 'Lincoln-Douglas', also: Object.freeze(['LD', 'L.D.', 'Lincoln', 'Douglas']) }),
  Object.freeze({ name: 'Public Forum', also: Object.freeze(['PF', 'P.F.', 'Forum']) }),
  Object.freeze({ name: 'Policy', also: Object.freeze(['CX', 'Cross-Ex', 'Cross-Examination', 'Team Policy', 'Policy HS']) }),
  Object.freeze({ name: 'World Schools', also: Object.freeze(['Worlds', 'WS', 'WSD']) }),
  Object.freeze({ name: 'Big Questions', also: Object.freeze(['BQ', 'Big Q']) }),
]);

// The names and the whole-word aliases that show the card. "debate" on its own does too; "congressional debate" does
// not.
const NAMES = Object.freeze(DEBATE_EVENTS.map((e) => searchText(e.name)));
const ALIASES = Object.freeze([...DEBATE_EVENTS.flatMap((e) => e.also), 'debate', 'debates', 'debating'].map(searchText));

// True when the search names a debate event.
export const debateHandoffShows = (query) => searchMatch(query, NAMES, ALIASES);

// The card as HTML text. host: the host the page runs on (core/handoff.js handoffHref).
export const debateHandoffHtml = (host) => handoffHtml('debate', DEBATE_EVENTS.map((e) => e.name), { host });

// Adds the card to the picker list (el) for this search. Call it each time the list is drawn.
export function mountDebateHandoff(el, query, host = globalThis.location && globalThis.location.hostname) {
  if (el && debateHandoffShows(query)) el.insertAdjacentHTML('afterbegin', debateHandoffHtml(host));
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).handoff = Object.freeze({ searchText, searchMatch, DEBATE_EVENTS, debateHandoffShows, debateHandoffHtml, mountDebateHandoff });
