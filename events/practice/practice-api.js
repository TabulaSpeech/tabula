// Practice on your own: the one door to the practice data. The screens in this folder import the data modules only
// from here: the model (shapes, sections, limits), the store (pieces and runs in the events store) and the file (the
// season file with practice). Until those modules land on main, all three lines point at practice-store-stub.js.
export { NOTE_MAX, LABEL_MAX, CODE_MAX, MARK_LABEL_MAX, MARKS_MAX, LIMIT_MAX, sectionsOf, runLimit, currentVersion, finalVersion, partnerCodeError } from './practice-store-stub.js';
export { createPracticeStore, PRACTICE_KEY } from './practice-store-stub.js';
export { savePracticeSeasonFile } from './practice-store-stub.js';
