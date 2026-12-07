// Practice on your own: "Save my season file" from Practice home. A small sheet with one tick ("Include my notes", off)
// and "Save file". The file is the season file (core/season-file.js) with this device's rounds and practice pieces
// and runs; the data module behind practice-api.js builds and saves it (savePracticeSeasonFile). The draft run is never in it.
import { openSheet } from '../../core/sheet.js';
import { savePracticeSeasonFile } from './practice-api.js';

// The sheet's body as HTML text. Pure.
export const seasonSheetHtml = () => `<form id="pr-season-form" class="pr-form" novalidate>
    <label class="tick"><input type="checkbox" id="pr-season-notes"> Include my notes</label>
    <p class="field-help">The file holds your pieces and runs, and the rounds on this device. Notes stay out unless you tick the box.</p>
    <div class="ask-btns"><button class="b primary" type="submit">Save file</button></div>
  </form>`;

// shared: practice-screen.js. opener: where focus goes back.
export function openSeasonSheet(shared, opener) {
  const { env } = shared;
  const sheet = openSheet({
    title: 'Save my season file',
    className: 'pr-season-sheet',
    escLayer: env.ui.escLayer,
    behind: 'header, main',
    opener,
    keys: false,
    render(el) {
      el.innerHTML = seasonSheetHtml();
      el.querySelector('#pr-season-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const notes = el.querySelector('#pr-season-notes').checked;
        sheet.close();
        savePracticeSeasonFile(env, { includeComments: false, includeNotes: notes });
      });
    },
  });
  return sheet;
}
