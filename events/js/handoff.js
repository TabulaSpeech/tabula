// The hand-off to Tabula Debate in the event picker (#/pick). A debate round belongs in Tabula Debate, so when the judge
// searches for a debate event, a card on top of the results points there; with no search, the same card sits at the
// end of the list, after every speech event. The card and its words are shared (core/handoff.js). Pure but for
// mountDebateHandoff, which adds the card to the list the picker just drew.
// Congress is not on the list: Congressional Debate is judged here, in Speech Events (picker-screen.js).
import { handoffHtml, handoffMatch } from '../../core/handoff.js';

// The debate events judged in Tabula Debate: the name on the card, then the other words a judge may type.
export const DEBATE_EVENTS = Object.freeze([
  Object.freeze({ name: 'Lincoln-Douglas', words: 'LD' }),
  Object.freeze({ name: 'Public Forum', words: 'PF' }),
  Object.freeze({ name: 'Policy', words: 'CX Cross-Examination' }),
  Object.freeze({ name: 'World Schools', words: 'WSD' }),
  Object.freeze({ name: 'Big Questions', words: 'BQ' }),
]);

// Each event as one search term. "debate" belongs to every term, so a search for "debate" shows the card, but
// "congressional debate" does not ("congressional" fits no term).
const TERMS = DEBATE_EVENTS.map((e) => e.name + ' ' + e.words + ' debate');

// Where the card goes for a search: 'top' (it names a debate event), 'end' (no search) or '' (no card).
export function debateHandoffPlace(query) {
  if (!String(query || '').trim()) return 'end';
  return handoffMatch(query, TERMS) ? 'top' : '';
}

// The card as HTML text.
export const debateHandoffHtml = () => handoffHtml('debate', DEBATE_EVENTS.map((e) => e.name));

// Adds the card to the picker list (el) for this search. Call it each time the list is drawn.
export function mountDebateHandoff(el, query) {
  const place = debateHandoffPlace(query);
  if (el && place) el.insertAdjacentHTML(place === 'top' ? 'afterbegin' : 'beforeend', debateHandoffHtml());
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).handoff = Object.freeze({ DEBATE_EVENTS, debateHandoffPlace, debateHandoffHtml, mountDebateHandoff });
