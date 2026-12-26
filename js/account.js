// The Tabula account (roles plan step 3, per the server's accounts and roles plan): the profile fetch and
// cache, and the account paradigm as the one source while the judge is signed in. The "Judging for" picker that the
// profile feeds is js/judging.js. Other parts read acctProfile and myParadigm() only when called, never at load.
// Signed out (or on a page with no account server, such as the local helper): nothing here shows, and the app works
// as before, with the paradigm kept on this device. Only the profile goes to the server, never round content.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// The last profile the server sent, so the picker and paradigm still work offline at a tournament. A 401 clears it.
const PROFILE_CACHE = L.STORE_KEYS.profile;
// The stored copy of the profile never holds the server's account_mark, only its hash (core/assigned.js cacheableProfile).
const acctCacheable = window.TabulaCore && TabulaCore.assigned ? TabulaCore.assigned.cacheableProfile : ({ account_mark: _m, ...p }) => p;
// Set once the "copy your paradigm to your account" offer was shown on this device.
const COPY_OFFERED = 'tabula.paradigmCopyOffered.v1';

// The cached copy starts with the ballot send switch off for every team (L.cachedProfile); only a fresh answer turns it on.
let acctProfile = L.cachedProfile(store.get(PROFILE_CACHE, null)); // null = signed out (or never signed in here)
let acctDirty = false; // the Settings paradigm box has changes not saved yet
let acctCheckedAt = 0;
// True only after the account server said "signed out" (401). Offline, or on a page with no account server (the local
// helper), it stays false, so no Sign in shows that could not work.
let acctOut = false;
// Only a fresh server response may personalise the family avatar. Cached paradigms are separate.
let accountNavProfile = null;
let accountNavCheck = 0;
const accountAvatarFallback = document.querySelector('#account-avatar svg').cloneNode(true);
function verifiedNavigationProfile(profile, photo) {
  if (!profile) return null;
  const safePhoto = typeof photo === 'string' && /^\/api\/v1\/users\/[A-Za-z0-9_-]+\/photo$/.test(photo) ? photo : '';
  return { name: profile.displayName.trim(), photo: safePhoto };
}
function renderAccountAvatar() {
  const avatar = document.querySelector('#account-avatar');
  const profile = accountNavProfile;
  document.querySelector('#family-account [data-tabula-link="signin"]').hidden = Boolean(profile);
  avatar.replaceChildren();
  const initial = accountNavProfile && Array.from(accountNavProfile.name)[0];
  const fallback = () => { if (accountNavProfile !== profile) return; avatar.replaceChildren(); if (initial) avatar.textContent = initial.toLocaleUpperCase(); else avatar.append(accountAvatarFallback.cloneNode(true)); };
  fallback();
  if (accountNavProfile?.photo) {
    const img = document.createElement('img'); img.alt = ''; img.src = accountNavProfile.photo;
    img.addEventListener('error', fallback, { once: true }); avatar.replaceChildren(img);
  }
}

// The paradigm the app judges by (the "My own paradigm" text): the account's when signed in, else this device's.
function myParadigm() { return L.activeParadigm(acctProfile, S.customParadigm); }

// The one place that changes the signed-in state. R.ai.customParadigm (what the prompts read) follows it here; the
// Analysis box writes it only while signed out (js/insights.js).
const acctPerson = (p) => (p ? JSON.stringify([p.displayName, p.account_mark || p.account_mark_hash || '', p.programs.map((x) => [x.id, x.role])]) : '');
function applyProfile(next) {
  if (typeof resetPracticeFeedback === 'function') resetPracticeFeedback();
  if (!next) { accountNavCheck++; accountNavProfile = null; }
  const was = acctProfile;
  acctProfile = next;
  if (next) store.set(PROFILE_CACHE, acctCacheable(next)); else store.del(PROFILE_CACHE);
  if (typeof asgAccountChanged === 'function') asgAccountChanged(next); // assigned rounds: push again with the session (js/assigned.js)
  if (acctPerson(was) !== acctPerson(next)) schoolRefused = null;
  syncJudging(next);
  // Signed out, another person or another school: the last answer about AI is not theirs. Off until the server answers.
  if (acctPerson(was) !== acctPerson(next)) clearCaps(); else dropStaleCaps();
  // Signed out with no account before, the round keeps its own paradigm text, as it always did.
  if (next || was) R.ai.customParadigm = myParadigm();
  save();
  renderJudging(); renderAccount(); renderAccountAvatar();
  if (R.tab === 'analysis') renderAnalysis();
}

async function refreshProfile() {
  acctCheckedAt = Date.now();
  const navigationCheck = ++accountNavCheck;
  const req = L.profileGet();
  let out, body;
  accountNavProfile = null; renderAccountAvatar();
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(8000) });
    body = res.status === 200 ? await res.json().catch(() => null) : null;
    out = L.profileOutcome(res.status, body);
  } catch { out = { state: 'unknown' }; } // offline: keep the cached profile
  // No answer: keep the cached profile, but AI needs an answer now, so it is off (js/caps.js).
  // An old question that fails late does not undo a newer answer.
  if (out.state === 'unknown') { if (navigationCheck === accountNavCheck) { capsRetry = true; clearCaps(); } return; }
  if (navigationCheck === accountNavCheck) accountNavProfile = out.state === 'in' && navigator.onLine !== false ? verifiedNavigationProfile(out.profile, body?.photo) : null;
  acctOut = out.state === 'out';
  applyProfile(out.state === 'in' ? out.profile : null);
  // Signed in: the AI gate for this round. The promise ends only after the capabilities answer (the welcome waits on it).
  if (out.state === 'in') { maybeOfferParadigmCopy(); await refreshCaps(R.programId); }
  else clearCaps(); // signed out: forget the record (AI-POLICY §6d)
}

// The server refused a call because the session ended (a 401 from hosted AI): show the way back in at once.
function acctSignedOut() { acctOut = true; applyProfile(null); clearCaps(); }

// Saves the paradigm to the account. Returns '' when saved, else what to tell the judge.
async function putParadigm(text) {
  const req = L.profilePut({ paradigm: L.cleanParadigm(text) });
  let res;
  try { res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); }
  catch { return 'Not saved. Check your internet connection and try again. Your text stays here.'; }
  if (res.status === 401) { acctSignedOut(); return 'Not saved: you are signed out. Use Sign in at the top to sign in again.'; }
  const out = L.profileOutcome(res.status, res.ok ? await res.json().catch(() => null) : null);
  if (out.state !== 'in') return res.status === 400 ? 'Not saved: the server did not accept this text.' : 'Not saved. The account server did not answer. Try again in a minute.';
  applyProfile(out.profile);
  if (!capsRecord) refreshCaps(R.programId); // that answer changed the person or the school
  return '';
}

// On the first sign-in on this device: if the account has no paradigm and this device has one, offer once to copy it.
// Never while a speech clock runs or another dialog is open; the offer then waits for the next check.
async function maybeOfferParadigmCopy() {
  if (R.run || modalOpen()) return;
  if (!L.shouldOfferParadigmCopy({ profile: acctProfile, localText: S.customParadigm, offered: store.get(COPY_OFFERED, false) })) return;
  store.set(COPY_OFFERED, true);
  const ok = await ask({
    title: 'Copy your paradigm to your account?',
    body: 'Your account has no paradigm yet. Copy this device\'s paradigm to it, so every device uses it?',
    buttons: [{ label: 'Not now', value: false, kind: 'plain' }, { label: 'Copy it', value: true, kind: 'primary' }], cancelValue: false,
  });
  if (!ok) return;
  if (L.paradigmError(S.customParadigm)) {
    $('#acct-paradigm').value = S.customParadigm; acctDirty = true; renderAcctCount(); // waits in Settings, not saved
    return toast(L.paradigmError(S.customParadigm) + ' It is in Settings now. Shorten it there, then save.', { kind: 'error' });
  }
  const err = await putParadigm(S.customParadigm);
  toast(err || 'Your paradigm is now in your account.', err ? { kind: 'error' } : undefined);
}

// ---------- the account paradigm in Settings ----------
function renderAccount() {
  const on = Boolean(acctProfile);
  $('#account-card').hidden = !on;
  // Signed out (the server said so): the way in, in the top bar and in Settings. The app stays open with no sign-in
  // wall (owner decision 2026-11-23); this is only the door for judges who bought rounds.
  const signin = L.accountLinks(location.href).signin;
  $('#signin-link').hidden = on || !acctOut;
  $('#signin-card').hidden = on || !acctOut;
  $('#signin-link').href = signin;
  const custom = $('#paradigm-pick option[value="custom"]');
  if (custom) custom.textContent = on ? 'My own paradigm (from my Tabula account)' : 'My own paradigm (paste it in Decide → Analysis)';
  if (!on) return;
  const who = acctProfile.displayName ? 'Signed in as ' + acctProfile.displayName + '. ' : 'Signed in. ';
  $('#acct-who').textContent = who + 'Saved in your account for every device. Used for "My own paradigm".';
  const box = $('#acct-paradigm');
  if (!acctDirty && document.activeElement !== box) box.value = acctProfile.paradigm;
  renderAcctCount();
}
function renderAcctCount() {
  const err = L.paradigmError($('#acct-paradigm').value);
  const n = L.cleanParadigm($('#acct-paradigm').value).length;
  const count = $('#acct-count');
  count.textContent = err || n.toLocaleString('en-US') + ' of ' + L.MAX_PARADIGM.toLocaleString('en-US') + ' characters';
  tone(count, err ? 'error' : 'quiet');
}
$('#signin-go').addEventListener('click', () => { location.href = $('#signin-link').href; }); // the same page as the top bar
$('#acct-paradigm').addEventListener('input', () => { acctDirty = true; tone($('#acct-status'), 'quiet'); $('#acct-status').textContent = ''; renderAcctCount(); });
$('#acct-save').addEventListener('click', async () => {
  const text = $('#acct-paradigm').value, status = $('#acct-status');
  const tooLong = L.paradigmError(text);
  if (tooLong) { tone(status, 'error'); status.textContent = tooLong; return; }
  $('#acct-save').disabled = true;
  tone(status, 'quiet'); status.textContent = 'Saving…';
  const err = await putParadigm(text);
  $('#acct-save').disabled = false;
  if (!err) { acctDirty = false; renderAccount(); }
  tone(status, err ? 'error' : 'ok');
  status.textContent = err || 'Saved to your account.';
});

// Check the account at start, and again when the judge comes back to this tab (they may have signed in elsewhere).
applyProfile(acctProfile); // the cached profile at once (it may be offline), then what the server says now
// The first check at app start. The welcome waits for it (js/help.js welcomeWhenKnown, started in app.js).
const acctBoot = refreshProfile();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - acctCheckedAt > 60000) refreshProfile();
});

// Cross-app/account links keep this tab and its clocks intact.
function renderAccountNavigation() {
  const links = L.accountLinks(location.href);
  document.querySelectorAll('[data-tabula-link]').forEach((a) => {
    a.href = links[a.dataset.tabulaLink];
    a.target = '_blank'; a.rel = 'noopener';
  });
}
renderAccountNavigation();
const accountNavigations = [...document.querySelectorAll('.account-nav')];
function closeAccountNavigations(except) { accountNavigations.forEach(menu => { if (menu !== except && !(except && menu.contains(except))) menu.open = false; }); }
accountNavigations.forEach(menu => menu.querySelector('summary').addEventListener('click', () => closeAccountNavigations(menu)));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const menu = accountNavigations.find(menu => menu.open);
  if (menu) { e.preventDefault(); menu.open = false; menu.querySelector('summary').focus(); }
});
document.addEventListener('click', (e) => {
  const menu = e.target.closest('.account-nav');
  if (!menu) closeAccountNavigations();
  if (menu && e.target.closest('[data-tabula-link]')) { renderAccountNavigation(); closeAccountNavigations(); (familyMobile.matches ? document.querySelector('#family-account summary') : menu.querySelector('summary')).focus(); }
  if (familyMobile.matches && e.target.closest('#settings-btn, #format-chip, #help-menu [role=menuitem]')) closeAccountNavigations();
});
document.addEventListener('focusin', (e) => {
  if (typeof modalOpen === 'function' && modalOpen()) return;
  if (!e.target.closest('.family-navigation')) closeAccountNavigations();
});
window.addEventListener('offline', () => { accountNavCheck++; accountNavProfile = null; renderAccountAvatar(); });
window.addEventListener('online', () => refreshProfile());

// Move existing controls, with their existing listeners, into Account on phones. The order here is the menu order.
// The running clock is not one of them: off Flow it has the header's second line (account-nav.css), always in view.
const familyMobile = matchMedia('(max-width: 819.98px)');
const familyMobileTools = document.querySelector('#family-mobile-tools');
const familyControls = ['#format-chip', '.help-wrap', '#settings-btn', '#family-apps', '#rounds-pill', '#net-note'].map(selector => {
  const node = document.querySelector(selector), slot = document.createComment('family control home');
  node.before(slot); return { node, slot };
});
function placeFamilyControls() {
  closeAccountNavigations();
  if (typeof closeHelpMenu === 'function') closeHelpMenu();
  for (const { node, slot } of familyControls) {
    if (familyMobile.matches) familyMobileTools.append(node); else slot.after(node);
  }
  document.querySelector('#help-btn').textContent = familyMobile.matches ? 'Help' : '?';
}
familyMobile.addEventListener('change', placeFamilyControls);
placeFamilyControls();
