// The Tabula account in the app (roles plan step 3, per the server's accounts and roles plan): the
// "Judging for" choice at round start, and the account paradigm as the one source when the judge is signed in.
// Only the profile (name, paradigm, schools) goes to or comes from the server. Round content never does.
// One part of logic.js (pure logic, no DOM). logic.js joins the parts into one API; index.html loads the parts first.
(function (root) {
  'use strict';
  const part = (name) => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : root.PolicyLogicParts[name]);
  const F = part('format');

  const PROFILE_URL = '/api/v1/me/profile';
  // The server's limit for the paradigm.
  const MAX_PARADIGM = 5000;
  // The server's program id rule. Another id would be ignored as "Just me".
  const PROGRAM_ID = /^[A-Za-z0-9_-]{8,64}$/;

  // GET /api/v1/me/profile -> { displayName, paradigm, photo, programs: [{ id, name, role, practiceSend }] }. Returns a
  // clean { displayName, paradigm, programs } or null when the body is not a profile. Bad program rows are dropped.
  // practiceSend is true only when the server sent exactly true (the team may send practice ballots now); else false.
  function parseProfile(j) {
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
    const str = (v) => (typeof v === 'string' ? v : '');
    const programs = (Array.isArray(j.programs) ? j.programs : [])
      .filter((p) => p && typeof p.id === 'string' && PROGRAM_ID.test(p.id) && typeof p.name === 'string' && p.name.trim())
      .map((p) => ({ id: p.id, name: p.name.trim(), role: str(p.role), practiceSend: p.practiceSend === true }));
    // account_mark: the server's stable, opaque mark of the account (assigned rounds use it to see a session change).
    // A cached profile holds only the mark's hash (account_mark_hash; js/account.js stores it so), never the mark.
    const mark = typeof j.account_mark === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(j.account_mark) ? { account_mark: j.account_mark }
      : typeof j.account_mark_hash === 'string' && /^[0-9a-f]{16}$/.test(j.account_mark_hash) ? { account_mark_hash: j.account_mark_hash } : {};
    return { displayName: str(j.displayName), paradigm: str(j.paradigm), programs, ...mark };
  }

  // The profile cached on this device, as the page starts with it. practiceSend is off for every team until the
  // server answers again in this visit, so a failed or missing profile call never shows the ballot send sheet.
  function cachedProfile(j) {
    const p = parseProfile(j);
    return p && { ...p, programs: p.programs.map((x) => ({ ...x, practiceSend: false })) };
  }

  // What a profile answer means. 200 with a profile: signed in. 401: signed out (forget the cached profile).
  // Anything else (offline, server trouble, a page with no account server): unknown, so the app keeps its cache.
  function profileOutcome(status, body) {
    if (status === 401) return { state: 'out' };
    const profile = status === 200 ? parseProfile(body) : null;
    return profile ? { state: 'in', profile } : { state: 'unknown' };
  }

  // The fetch for the profile. The session cookie is same-site, so same-origin credentials carry it.
  function profileGet() { return { url: PROFILE_URL, init: { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } } }; }

  // The PUT that saves the profile. The server refuses a write without X-Tabula: 1 and the page's own Origin.
  // The page sends Referrer-Policy: no-referrer, which makes the browser send "Origin: null" on a same-origin PUT;
  // referrerPolicy 'strict-origin' sends the real origin (and never more than the origin as the referrer).
  function profilePut(fields) {
    return {
      url: PROFILE_URL,
      init: {
        method: 'PUT', credentials: 'same-origin', referrerPolicy: 'strict-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json', 'X-Tabula': '1' },
        body: JSON.stringify(fields),
      },
    };
  }

  // The paradigm text as the server stores it. The server refuses control characters other than new lines, and a
  // paradigm pasted from Tabroom often has tabs, so tabs become spaces and other control characters go.
  function cleanParadigm(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
  }
  // '' when the paradigm can be saved, else the reason in plain words.
  function paradigmError(text) {
    const n = cleanParadigm(text).length;
    return n > MAX_PARADIGM ? 'Your paradigm is ' + n.toLocaleString('en-US') + ' characters. The limit is ' + MAX_PARADIGM.toLocaleString('en-US') + '.' : '';
  }

  // The paradigm the app judges by: the account's when signed in (profile not null), else the one on this device.
  function activeParadigm(profile, localText) { return profile ? profile.paradigm : String(localText || ''); }

  // Offer once (per device) to copy the device paradigm up, only when the account has none and the device has one.
  function shouldOfferParadigmCopy(st) {
    const s = st || {};
    return Boolean(!s.offered && s.profile && !cleanParadigm(s.profile.paradigm) && cleanParadigm(s.localText));
  }

  // The "Judging for" options: one per school, then "Just me" (value ''). No schools (or signed out): no picker.
  function judgingOptions(profile) {
    const programs = profile ? profile.programs : [];
    if (!programs.length) return [];
    return [...programs.map((p) => ({ value: p.id, label: 'Judging for: ' + p.name })), { value: '', label: 'Just me' }];
  }
  // The program a round judges for: the wanted id while the judge still belongs to that school, else null ("Just me").
  function judgingFor(wanted, profile) {
    return profile && typeof wanted === 'string' && profile.programs.some((p) => p.id === wanted) ? wanted : null;
  }
  // The choice is made at round start. Once a speech clock has run, the round keeps it, so one round never mixes
  // two schools' policies and pools.
  function judgingLocked(round) { return Boolean(round && (round.run || Object.keys(round.timeLeft || {}).length)); }
  // The round's school is set: a speech clock has run, or the round came from a file that names a school.
  const schoolFixed = (round) => judgingLocked(round) || Boolean(round && round.programFixed === true);
  // Whose rules this round has, for the person signed in now. Only 'own' and 'school' may have AI: when the app does not
  // know the school, AI is off, and the round never becomes the judge's own.
  //   'signedOut'  nobody is signed in
  //   'school'     the round's school is on this account
  //   'notMember'  it is not (another person on this computer), or the server said so (refused: that school's id)
  //   'ended'      the server said that it is a school's round, and the app does not know the school
  //   'unknown'    the clock ran with nobody signed in, and this person has schools: they choose once
  //   'own'        "Just me", a person with no schools, or an assigned round (which has no AI by its own rule)
  function roundSchool(round, profile, refused) {
    const r = round || {}, id = r.programId || null;
    if (r.assigned) return 'own';
    if (!profile) return 'signedOut';
    if (r.schoolEnded === true) return 'ended';
    if (id) return judgingFor(id, profile) && refused !== id ? 'school' : 'notMember';
    return !schoolFixed(r) || r.programKnown === true || !profile.programs.length ? 'own' : 'unknown';
  }
  // The round's school fields after the account changed. A sign-out never takes the school off a round, and a round with
  // a clock or words in it never gets one by itself: another judge may have run it. saved: the last choice on this device, for a round
  // before its first speech. hasWork: the round has flow, transcript or ballot text, so it is not a new round;
  // when nobody was signed in then, it is set like a round with a clock, so a judge with schools chooses.
  // programKnown is true when an account was signed in at the choice, so a null programId really means "Just me".
  function roundSchoolFields(round, saved, profile, hasWork) {
    const id = round.programId || null, known = id !== null || round.programKnown === true;
    if (schoolFixed(round) || hasWork) return { programId: id, programKnown: known, programFixed: round.programFixed === true || (Boolean(profile) && !known) };
    if (!profile) return { programId: id, programKnown: id !== null };
    if (judgingFor(id, profile)) return { programId: id, programKnown: true };
    return { programId: judgingFor(saved, profile), programKnown: true };
  }
  // The same fields for a round opened from a file. A file that names a school keeps it, whoever opens it. A file that
  // names none is "Just me", unless it says that the school was not known. A damaged name is a school nobody is in.
  function openedSchool(round) {
    const r = round || {}, id = r.programId, named = id !== null && id !== undefined && id !== '';
    return { programId: named ? (typeof id === 'string' ? id : 'damaged') : null, programFixed: named, programKnown: named || r.programKnown !== false, programAt: 0 };
  }
  // What a Home link's ?program= asks for. requested: 'none' ("Just me") or a school id. -> { wanted, valid }: wanted is
  // the program id (null for "Just me"); valid is false when the school is not on this account (or signed out).
  function launchJudging(requested, profile) {
    if (requested === 'none') return { wanted: null, valid: true };
    const wanted = judgingFor(requested, profile);
    return { wanted, valid: wanted !== null };
  }
  // The note under "Judging for" after a Home link (requested null: no link). '' means no note: nothing to choose
  // (signed out or no schools), or the round already uses the link's choice. Text only; it changes no round.
  function launchJudgingNote(requested, profile, round) {
    if (requested === null || requested === undefined || !judgingOptions(profile).length) return '';
    const { wanted, valid } = launchJudging(requested, profile);
    if (!valid) return 'The school you chose on Home is not on this account.';
    if (((round && round.programId) || null) === wanted) return '';
    // The name the "Judging for" picker shows: the school's name, or the picker's "Just me" label.
    const who = wanted ? profile.programs.find((p) => p.id === wanted).name : judgingOptions(profile).find((o) => o.value === '').label;
    return schoolFixed(round) && roundSchool(round, profile) !== 'unknown'
      ? 'You chose ' + who + ' on Home. A new round uses it. This round does not change.'
      : 'You chose ' + who + ' on Home. To use it for this round, select it in "Judging for". A new round uses it too.';
  }
  // The round's format locks at the same moment (docs/design/FORMAT-PICK.md §3): one rule, so the two locks never drift.
  const formatLocked = (round) => judgingLocked(round);

  // The body of a hosted AI call (the server API's app client contract): the call's own fields, with the round
  // id and the round's program always from the round, so no call can send a different school.
  // format and formatVersion also come from the round, never from the call: the server builds the rules text from its
  // own copy of that format version (ARCHITECTURE.md §9), so the client never sends rules text.
  function hostedAiBody(round, call) {
    return Object.assign({}, call, { roundId: round.id, programId: judgingId(round.programId) }, F.formatFields(F.formatOf(round)));
  }
  const judgingId = (id) => (typeof id === 'string' && PROGRAM_ID.test(id) ? id : null);

  const api = {
    PROFILE_URL, MAX_PARADIGM, parseProfile, cachedProfile, profileOutcome, profileGet, profilePut, cleanParadigm, paradigmError,
    activeParadigm, shouldOfferParadigmCopy, judgingOptions, judgingFor, judgingLocked, schoolFixed, roundSchool, roundSchoolFields, openedSchool, launchJudging, launchJudgingNote, formatLocked, hostedAiBody,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).account = api;
})(typeof window !== 'undefined' ? window : globalThis);
