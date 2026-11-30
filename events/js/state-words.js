// Tabula Speech Events: the one place that names a round's state in words. Two state machines use these words:
//   CARD_WORDS  the ballot card's status on My day (cards.js cardStatus), one word per status id.
//   ROOM_WORDS  the room's stage (room.state: setup, judging, ranking, review, done), shown in the Rooms list, History,
//               the type page, the palette and the room workspace.
// The ids are saved data and never change; only these words change. The same meaning gets the same word in both
// machines: "Not started" is shared. A room in review reads "Comments open" (true for ranked, Rate and comments-only
// rounds alike); a card with its ranks copied reads "Ranks copied (comments open)" (ranks in, not yet marked submitted).
// Pure: no DOM, no storage.

export const RANKS_IN_WORD = 'Ranks copied (comments open)';
export const NOT_STARTED_WORD = 'Not started';
export const ALL_COPIED_WORD = 'All copied';
export const COMMENTS_OPEN_WORD = 'Comments open';

export const CARD_WORDS = Object.freeze({
  notStarted: NOT_STARTED_WORD,
  judging: 'Judging',
  ranksIn: RANKS_IN_WORD,
  submitted: 'Submitted',
  done: 'Done',
  cancelled: 'Cancelled',
});

export const ROOM_WORDS = Object.freeze({
  setup: NOT_STARTED_WORD,
  judging: 'Timing speeches',
  ranking: 'Ranking',
  review: COMMENTS_OPEN_WORD,
  done: ALL_COPIED_WORD,
});

// The short form of each room word, for a narrow phone row (History at 320 px). The long word stays the accessible
// name, so a screen reader always hears the full word.
export const ROOM_SHORT_WORDS = Object.freeze({
  setup: NOT_STARTED_WORD,
  judging: 'Timing',
  ranking: 'Ranking',
  review: 'Comments',
  done: 'Copied',
});

// The short form of each card word, for a My day row at 340 px. The long word stays in the row's accessible name, so
// a screen reader always hears the full word; the Up next card shows the long word.
export const CARD_SHORT_WORDS = Object.freeze({
  notStarted: NOT_STARTED_WORD,
  judging: 'Judging',
  ranksIn: 'Ranks copied',
  submitted: 'Submitted',
  done: 'Done',
  cancelled: 'Cancelled',
});

// The word for a room's stage; an unknown or missing state reads as not started (the old fallback was setup).
export const roomWord = (state) => (Object.prototype.hasOwnProperty.call(ROOM_WORDS, state) ? ROOM_WORDS[state] : ROOM_WORDS.setup);

// Does this word already say the comments are open? History then does not add a second "Comments open" pill.
export const saysCommentsOpen = (word) => word === COMMENTS_OPEN_WORD || word === RANKS_IN_WORD;

// The action that starts a new round, everywhere (My day, the type page, the palette).
export const START_ROUND = 'Start a round';

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).stateWords = Object.freeze({ CARD_WORDS, CARD_SHORT_WORDS, ROOM_WORDS, ROOM_SHORT_WORDS, RANKS_IN_WORD, NOT_STARTED_WORD, ALL_COPIED_WORD, COMMENTS_OPEN_WORD, roomWord, saysCommentsOpen, START_ROUND });
