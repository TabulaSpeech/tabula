// Debate's wiring of the shared keep-data and install-hint rules (core/keep-data.js, core/install-hint.js): the
// Settings line, the ask to keep the data, and the Home Screen sheet. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as KEEP from './core/keep-data.js';
import * as HINT from './core/install-hint.js';

const require = createRequire(import.meta.url);
const L = require('./logic.js');
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const IOS_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// Why: two copies of the backup rule would drift apart, so Debate and Speech Events would remind judges at different moments.
test('Debate uses the shared backupDue, with its own dayOver', () => {
  assert.equal(L.backupDue, KEEP.backupDue);
  const saved = Date.now() - 3 * 3600 * 1000;
  assert.equal(L.backupReminderDue({ lastSavedAt: saved, lastBackupAt: null, dismissedAt: null, now: Date.now() }), true);
});

// Why: the Settings line is how a judge learns that the browser may delete their ballots; a wrong or missing line hides the risk.
test('the Settings line says what the browser does, and how to keep the data', () => {
  assert.equal(L.keepStateText('kept', 'ios-safari'), 'This browser keeps your saved rounds and ballots.');
  assert.match(L.keepStateText('may-clear', 'ios-safari'), /may delete your saved rounds and ballots, for example when the device is low on space or Tabula is not used for a while\. Download a backup after each tournament day, or add Tabula to your Home Screen\./);
  assert.match(L.keepStateText('may-clear', 'android-chrome'), /add Tabula to your Home Screen\.$/);
  assert.match(L.keepStateText('may-clear', 'desktop'), /, or install Tabula\.$/, 'a computer installs; it has no Home Screen');
  assert.doesNotMatch(L.keepStateText('may-clear', null), /Home Screen|install/, 'no advice that cannot be followed');
  assert.match(L.keepStateText('unknown', null), /does not say whether it keeps.*Download a backup/);
  assert.match(read('js/keep.js'), /L\.keepStateText\(state, hint \? hint\.kind : null\)/);
  assert.match(read('js/keep.js'), /\n\/\/ Never let a browser's storage answer break the page: both run in the background\.\nrenderKeepState\(\)\.catch\(\(\) => \{\}\);/, 'the Settings line is drawn at load');
});

// Why: the sheet must come by itself only where data is really at risk (iPhone and iPad Safari), only once, and never after "Don't show again", or it nags.
test('the Home Screen sheet is offered once, on iPhone and iPad Safari only', () => {
  const ios = HINT.installHint({ ua: IOS_SAFARI, standalone: false });
  assert.equal(ios.kind, 'ios-safari');
  assert.equal(L.offerInstallSheet({ hint: ios, never: false, offered: false }), true);
  assert.equal(L.offerInstallSheet({ hint: ios, never: false, offered: true }), false);
  assert.equal(L.offerInstallSheet({ hint: ios, never: true, offered: false }), false);
  assert.equal(L.offerInstallSheet({ hint: { kind: 'desktop', steps: [], why: '' } }), false);
  assert.equal(L.offerInstallSheet({ hint: null }), false);
  assert.equal(L.offerInstallSheet({ hint: HINT.installHint({ ua: IOS_SAFARI, standalone: true }) }), false, 'already on the Home Screen');
});

// Why: a Home Screen app on iPhone and iPad has its own storage, apart from Safari; a judge who switches without a backup finds every saved ballot gone.
test('the iOS sheet tells the judge to back up in Safari and restore in the Home Screen app', () => {
  const html = read('index.html');
  const sheet = html.slice(html.indexOf('<div id="install-sheet"'), html.indexOf('<div id="copy-sheet"'));
  assert.match(sheet, /role="dialog" aria-modal="true" aria-labelledby="install-title" aria-describedby="install-why"/);
  // CHANGED: it says first what the judge has to do. Old line:
  // assert.match(sheet, /<p class="warn" id="install-copy" hidden>The Home Screen app keeps its own copy of your data, apart from Safari\. Before you switch, download a backup here in Safari\. Then open Tabula from your Home Screen and restore it \(History, then Back up and restore\)\.<\/p>/);
  assert.match(sheet, /<p class="warn" id="install-copy" hidden>Your rounds don't move to the Home Screen app by themselves\. Download a backup here in Safari first\. Then open Tabula from your Home Screen and restore it: History, Back up and restore\.<\/p>/);
  assert.match(sheet, /id="install-backup" type="button" hidden>Download backup<\/button>/);
  assert.match(sheet, /id="install-never" type="button">Don't show again<\/button>/);
  const js = read('js/keep.js');
  assert.match(js, /const ios = hint\.kind === 'ios-safari';\s*\$\('#install-copy'\)\.hidden = !ios;\s*\$\('#install-backup'\)\.hidden = !ios;/, 'always on iPhone and iPad, whatever is saved');
  assert.match(js, /\$\('#install-backup'\)\.addEventListener\('click', \(\) => downloadBackup\(false\)\);/);
});

// Why: a dialog that does not take focus leaves keyboard and screen-reader users behind it, and shortcuts behind it would act on the hidden page.
test('the sheet takes focus on open and blocks page shortcuts while open', () => {
  const js = read('js/keep.js');
  assert.match(js, /installDlg\.open\(\$\('#install-done'\)\);/);
  assert.doesNotMatch(js, /installDlg\.open\(opener/);
  assert.match(read('js/core.js'), /function modalOpen\(\) \{[^\n]*!\$\('#install-sheet'\)\.hidden/);
  assert.match(js, /\$\('#keep-backup'\)\.addEventListener\('click', \(\) => \{ showTab\('log'\); \$\('#backup-go'\)\.focus\(\); \}\);/);
});

// Why: the asked-once mark is about this browser; restored on a new device or into the Home Screen app, it would stop that browser from ever being asked.
test('a restore keeps this browser\'s own asked-once mark, not the backup\'s', () => {
  assert.match(read('js/decide.js'), /if \(oldStorage\[PERSIST_ASKED\] != null\) entries\[PERSIST_ASKED\] = oldStorage\[PERSIST_ASKED\]; else delete entries\[PERSIST_ASKED\];/);
});

// Why: without the offered mark the sheet would open after every saved ballot; on top of another dialog it would fight that dialog for focus and Esc.
test('the automatic sheet opens once, and never over another dialog', () => {
  const js = read('js/keep.js');
  assert.match(js, /if \(L\.offerInstallSheet\(\{ hint, never: S\.installHintNever, offered: S\.installHintOffered \}\) && !modalOpen\(\)\) \{\s*S\.installHintOffered = true; saveSettings\(\);\s*openInstallSheet\(\);/);
});

// Why: a computer has no Home Screen; a button that says so would send the judge looking for something that is not there.
test('the Settings button names what this browser can do', () => {
  const js = read('js/keep.js');
  assert.match(js, /\$\('#keep-install'\)\.hidden = !hint;/);
  assert.match(js, /\$\('#keep-install'\)\.textContent = hint\.kind === 'ios-safari' \? 'Add to Home Screen' : 'Install Tabula';/);
});

// Why: asking the browser on every save would repeat a permission prompt (Firefox shows one); the shared helper asks once and saves the time under Debate's own key.
test('a saved ballot asks the browser once to keep the data, under policyJudge.persistAsked.v1', () => {
  const js = read('js/keep.js');
  assert.match(js, /const PERSIST_ASKED = 'policyJudge\.persistAsked\.v1';/);
  assert.match(js, /await KEEP\.askToKeepOnce\(store, PERSIST_ASKED, Date\.now, navigator\);/);
  assert.match(read('js/decide.js'), /S\.lastSavedAt = Date\.now\(\); saveSettings\(\); renderBackup\(\);\s*afterBallotSaved\(\)\.catch\(\(\) => \{\}\);/);
  assert.match(js, /\$\('#install-never'\)\.addEventListener\('click', \(\) => \{ S\.installHintNever = true; saveSettings\(\); installDlg\.close\(\); \}\);/);
});

// Why: the asked-once rule needs a store that keeps the key; a store that refused Debate's key would throw at the first save.
test('askToKeepOnce with a Debate-style store asks once, then says asked-before', async () => {
  const data = new Map();
  const store = { get: (k, d) => (data.has(k) ? data.get(k) : d), set: (k, v) => { data.set(k, v); return true; } };
  let asks = 0;
  const nav = { storage: { persisted: async () => false, persist: async () => { asks++; return false; } } };
  assert.equal(await KEEP.askToKeepOnce(store, 'policyJudge.persistAsked.v1', 5, nav), 'may-clear');
  assert.equal(await KEEP.askToKeepOnce(store, 'policyJudge.persistAsked.v1', 6, nav), 'asked-before');
  assert.equal(asks, 1);
  assert.equal(data.get('policyJudge.persistAsked.v1'), 5);
});
