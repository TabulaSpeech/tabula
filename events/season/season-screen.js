// My season: the "Save my season file" part of Settings, Data. The file holds this device's Speech Events rounds,
// codes only unless the judge ticks the box. The rules are in season.js; the file's shape is core/season-file.js.
import { downloadFile } from '../../core/store.js';
import { build, fileName } from '../../core/season-file.js';
import { dayOf } from '../js/rooms.js';
import { APP, speechSeasonRounds } from './season.js';

// The Settings, Data part as HTML text: the button, the tick, and one line of help.
export const seasonSaveHtml = () => `<h3>Season file</h3>
    <div class="set-row"><button class="b" type="button" id="set-season">Save my season file</button>
      <label class="tick"><input type="checkbox" id="set-season-comments"> Include names and comments</label></div>
    <p class="field-help">Codes only, unless you tick the box. Open it in My season, from History.</p>`;

// Save the season file to the downloads. env: { rooms(), data, now(), ui }. Returns the file object, or null when
// there is no round to save.
export function saveSeasonFile(env, includeComments) {
  const rounds = speechSeasonRounds(env.rooms(), env.data.events, { includeComments });
  if (!rounds.length) { env.ui.toast('There are no rounds to save yet.', { key: 'season' }); return null; }
  const now = env.now();
  const file = build(rounds, { app: APP, now, includeComments: Boolean(includeComments) });
  downloadFile(fileName(APP, dayOf(now)), JSON.stringify(file, null, 2), 'application/json');
  env.ui.toast('The season file is in your downloads.', { key: 'season' });
  return file;
}
