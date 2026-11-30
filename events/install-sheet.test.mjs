// Tests for the iPhone and iPad "Add to Home Screen" sheet line for a judge with no rounds yet (events/js/install-sheet.js).
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { installHint } from '../core/install-hint.js';
import { installSheetHtml } from './js/install-sheet.js';

const IPHONE = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 };
const ANDROID = { ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.6312.99 Mobile Safari/537.36', platform: 'Linux armv81', maxTouchPoints: 5 };
const FIRST = /Add it before your first round\. The Home Screen app keeps its own saved rounds, apart from Safari, and rounds saved in Safari do not move over by themselves\./;

// Why: a judge who scores the first rounds in Safari and adds the app later opens an empty Home Screen app mid-tournament
// and may think the rounds are lost; telling them before the first round avoids that.
test('on iPhone and iPad with no rounds yet, the sheet says to add the app before the first round', () => {
  const hint = installHint(IPHONE);
  for (const auto of [true, false]) {
    const html = installSheetHtml(hint, { hasWork: false, auto });
    assert.match(html, FIRST);
    assert.doesNotMatch(html, /Rounds already saved/);
    assert.doesNotMatch(html, /data-ins="backup"/, 'nothing to back up yet');
  }
});

// Why: a judge with rounds saved needs the backup-and-restore line instead; the "first round" line would be wrong for them.
test('with rounds saved, the sheet keeps the backup line and drops the first-round line', () => {
  const html = installSheetHtml(installHint(IPHONE), { hasWork: true });
  assert.match(html, /Rounds already saved here stay in Safari\. To bring them along, download a backup first, then restore it in the Home Screen app \(Settings\)\./);
  assert.match(html, /data-ins="backup">Download a backup</);
  assert.doesNotMatch(html, FIRST);
});

// Why: Android keeps one copy for the browser and the installed app, so the Safari line there would mislead the judge.
test('the first-round line is for iPhone and iPad only', () => {
  const hint = installHint(ANDROID);
  assert.equal(hint.kind, 'android-chrome');
  assert.doesNotMatch(installSheetHtml(hint, { hasWork: false }), FIRST);
});
