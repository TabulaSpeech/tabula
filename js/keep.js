// Keeping the judge's data on this device (shared rules in core/keep-data.js and core/install-hint.js; Debate draws
// its own parts): ask the browser once to keep the saved data, say in Settings whether it does, and offer the Home
// Screen sheet after the first saved ballot.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

const KEEP = window.TabulaCore['keep-data'], HINT = window.TabulaCore['install-hint'];
const PERSIST_ASKED = 'policyJudge.persistAsked.v1';
// What Settings says for each answer (L.keepStateText).
const hintNow = () => HINT.installHint({ ua: navigator.userAgent, standalone: HINT.isStandalone(window), platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });

async function renderKeepState() {
  const hint = hintNow();
  const state = await KEEP.storageKept(navigator);
  const el = $('#keep-state');
  const text = L.keepStateText(state, hint ? hint.kind : null);
  if (el.textContent !== text) el.textContent = text;
  $('#keep-install').hidden = !hint;
  if (hint) $('#keep-install').textContent = hint.kind === 'ios-safari' ? 'Add to Home Screen' : 'Install Tabula';
}

// The Home Screen sheet: the steps for this browser, why, and on iPhone and iPad the backup to bring the data over.
const installDlg = modalDialog($('#install-sheet'), $('#install-card'), { name: 'install', rank: 85 });
function openInstallSheet() {
  const hint = hintNow(); if (!hint) return false;
  $('#install-title').textContent = hint.kind === 'ios-safari' ? 'Add Tabula to your Home Screen' : 'Install Tabula';
  $('#install-why').textContent = hint.why;
  $('#install-steps').innerHTML = hint.steps.map((s) => '<li>' + escapeHtml(s) + '</li>').join('');
  // On iPhone and iPad the Home Screen app has its own storage: always say how to bring the data over.
  const ios = hint.kind === 'ios-safari';
  $('#install-copy').hidden = !ios;
  $('#install-backup').hidden = !ios;
  // modalDialog remembers the opener (the focused button) and gives focus back to it on close.
  installDlg.open($('#install-done'));
  return true;
}
$('#install-x').addEventListener('click', () => installDlg.close());
$('#install-done').addEventListener('click', () => installDlg.close());
$('#install-never').addEventListener('click', () => { S.installHintNever = true; saveSettings(); installDlg.close(); });
$('#install-backup').addEventListener('click', () => downloadBackup(false));
$('#keep-install').addEventListener('click', () => openInstallSheet());
// Back up and restore lives in History: go there and put focus on its Download backup button.
$('#keep-backup').addEventListener('click', () => { showTab('log'); $('#backup-go').focus(); });

// After a ballot is saved to History (js/decide.js): ask the browser once to keep the data, then, the first time only,
// offer the Home Screen sheet on iPhone and iPad Safari (where an unused site's data can be deleted after about 7 days).
async function afterBallotSaved() {
  await KEEP.askToKeepOnce(store, PERSIST_ASKED, Date.now, navigator);
  renderKeepState().catch(() => {});
  const hint = hintNow();
  // Never on top of another dialog (one opened while the browser answered): then it waits for the next saved ballot.
  if (L.offerInstallSheet({ hint, never: S.installHintNever, offered: S.installHintOffered }) && !modalOpen()) {
    S.installHintOffered = true; saveSettings();
    openInstallSheet();
  }
}
// Never let a browser's storage answer break the page: both run in the background.
renderKeepState().catch(() => {});
