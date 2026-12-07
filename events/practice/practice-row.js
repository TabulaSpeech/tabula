// Practice on your own: the "Practice" row on top of the event picker (#/pick). It shows with an empty search, or a
// search that matches "practice", and opens Practice home. It is a link styled like a picker row, never a .pk-pick
// (those are events). picker-screen.js calls mountPracticeRow after mountDebateHandoff, so Practice comes first.

// True when the search shows the row: empty, or part of the word "practice" (3 letters or more), or holding it.
export function practiceRowShows(query) {
  const q = String(query || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  if (!q) return true;
  return q.split(' ').some((w) => (w.length >= 3 && 'practice'.startsWith(w)) || w.startsWith('practic'));
}

export const practiceRowHtml = () => `<a class="pk-practice" href="#/practice"><span class="pk-name">Practice</span>
    <span class="pk-practice-line">Practice on your own, with real signals.</span></a>`;

// Add the row to the picker list (el) for this search. Call it each time the list is drawn.
export function mountPracticeRow(el, query) {
  if (el && practiceRowShows(query)) el.insertAdjacentHTML('afterbegin', practiceRowHtml());
}
