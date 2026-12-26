// Tests for "Clean up my comments", events/js/cleanup.js. Run with: node --test
// No real AI call: replies are written by hand in the providers' reply shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../core/policy.js';
import * as C from './js/cleanup.js';
import { CLEANUP_PROMPT } from './prompts/cleanup.v1.js';
import { eventsGate } from '../test-caps.mjs';

const P = globalThis.TabulaCore.policy;
const NOW = 1_800_000_000_000;
const record = (features, extra = {}) => ({ v: 2, product: 'events', edition: '', subject: { role: 'coach', programId: 'p1', managed: false }, features, aiSetup: true, account: { plan: '', hosted: false }, issuedAt: NOW - 1, expiresAt: NOW + 60000, ...extra });
const gate = (rec, programId = 'p1') => P.gateFor({ record: rec, live: true, programId, now: NOW });
// CHANGED: AI needs the server's yes now, so "AI on" here is a live server record (was: no record, the solo app).
const ALLOWED = eventsGate(NOW);

const room = () => ({
  id: 'r1', eventId: 'duo', profile: {},
  entries: [
    { id: 'e1', code: 'A12', name: 'Maria Lopez', title: 'Our Town', author: 'Thornton Wilder', order: 1, status: 'done', notes: '', comment: 'maria was great but A12 rushed the end. better than A14.', commentSource: 'judge' },
    { id: 'e2', code: 'A14', name: 'Ben Li & Ana Diaz', order: 2, status: 'done', notes: 'ben + ana - focus drifted, nice energy', comment: '', commentSource: 'judge' },
    { id: 'e3', code: 'A1', order: 3, status: 'noShow', notes: 'no show', comment: '' },
    { id: 'e4', code: 'B7', order: 4, status: 'done', notes: '', comment: '' },
  ],
});
const EVENT = { id: 'duo', version: 1, name: 'Duo Interpretation' };
const reply = (msg, texts) => JSON.stringify({ comments: msg.sent.map((x, i) => ({ speaker: x.speaker, text: texts[i] })) });

// ---------- the button ----------

// Why: AI-POLICY §0 says policy removes; if the button showed (even greyed) with ballotDraft off, a school that banned AI would still see an AI tool in the room.
test('the button is gone when the gate turns the feature off', () => {
  assert.equal(C.cleanupPath({ gate: gate(record({})), hasKey: true }), 'none');
  assert.equal(C.showCleanupButton({ gate: gate(record({})), hasKey: true }), false);
  assert.equal(C.cleanupPath({ gate: P.gateFor({ off: true }), hasKey: true }), 'none');
  assert.equal(C.cleanupPath({ gate: undefined, hasKey: true }), 'none');
});

// Why: the gate must key on the contract feature ballotDraft (ARCHITECTURE §7); keying on another name would show the button to a school that turned clean-up off, or hide it from one that allowed it.
test('the gate reads the ballotDraft feature key', () => {
  assert.equal(C.FEATURE, 'ballotDraft');
  assert.equal(C.TASK, 'events.cleanup');
  assert.equal(C.cleanupPath({ gate: gate(record({ ballotDraft: { payer: 'self' } })), hasKey: true }), 'own');
  assert.equal(C.cleanupPath({ gate: gate(record({ aiFlow: { payer: 'self' } })), hasKey: true }), 'none');
});

// Why: a judge the server allows, with a key, must get the own-key path, and one with no key gets the Connect invite; otherwise E13's own-key feature is unreachable or shows a button that cannot work.
test('an allowed judge gets own key, or the Connect invite with no key; with no server answer, neither', () => {
  for (const hasKey of [true, false]) assert.equal(C.cleanupPath({ gate: P.gateFor({ now: NOW }), hasKey }), 'none', 'no server answer');
  assert.equal(C.cleanupPath({ gate: ALLOWED, hasKey: true }), 'own');
  assert.equal(C.cleanupPath({ gate: ALLOWED, hasKey: false }), 'connect');
});

// Why: a record that forbids key setup (aiSetup false) would make a "connect" button lead to a settings page the policy hides.
test('no Connect invite when the policy hides key setup', () => {
  const g = gate(record({ ballotDraft: { payer: 'self' } }, { aiSetup: false }));
  assert.equal(C.cleanupPath({ gate: g, hasKey: false }), 'none');
});

// Why: R6 and Q7 put hosted clean-up off by default for middle school rooms (some students are under 13); sending their comments through the Worker without the judge's choice breaks that promise.
test('hosted clean-up is off by default for middle school, on by opt-in', () => {
  assert.equal(C.hostedAllowed({ level: 'high' }), true);
  assert.equal(C.hostedAllowed({ level: 'middle' }), false);
  assert.equal(C.hostedAllowed({ level: 'middle', hostedOptIn: true }), true);
  assert.equal(C.hostedAllowed({ level: 'middle', hostedOptIn: 'yes' }), false);
  const paid = gate(record({ ballotDraft: { payer: 'program' } }, { aiSetup: false, account: { plan: 'school', hosted: true } }));
  assert.equal(C.cleanupPath({ gate: paid, hosted: true, level: 'high' }), 'hosted');
  assert.equal(C.cleanupPath({ gate: paid, hosted: true, level: 'middle' }), 'none');
  assert.equal(C.cleanupPath({ gate: paid, hosted: true, level: 'middle', hostedOptIn: true }), 'hosted');
  assert.equal(C.cleanupPath({ gate: ALLOWED, hosted: true, hasKey: true, level: 'middle' }), 'own');
});

// Why: the middle school rule needs a level; if levelOf ignored the room profile, a middle school room built with Custom rules (Q11) would default to hosted.
test('the level comes from the event file or the room profile', () => {
  assert.equal(C.levelOf({ profile: {} }, {}), 'high');
  assert.equal(C.levelOf({ profile: { level: 'middle' } }, {}), 'middle');
  assert.equal(C.levelOf({ profile: {} }, { level: 'middle' }), 'middle');
});

// ---------- scrubbing ----------

// Why: R6 and Q7 promise no codes, names, titles or authors leave the device; one leaked code ties a minor's comment to a tournament record at the AI provider.
test('the prompt holds no code, name, title or author from the room', () => {
  const msg = C.cleanupMessages(room(), EVENT);
  const all = msg.system + '\n' + msg.prompt;
  for (const v of ['A12', 'A14', 'B7', 'Maria', 'maria', 'Lopez', 'Ben', 'ben', 'Ana', 'ana', 'Diaz', 'Our Town', 'Thornton', 'Wilder']) {
    assert.ok(!new RegExp('(^|[^\\p{L}\\p{N}])' + v + '(?=$|[^\\p{L}\\p{N}])', 'u').test(all), v + ' leaked');
  }
  assert.match(msg.prompt, /\[Speaker 1\]/);
  assert.match(msg.prompt, /\[Speaker 2\]/, 'another entry\'s code in a comment is scrubbed too');
  assert.deepEqual(C.leaks(msg.prompt, msg.swaps), []);
});

// Why: a short code (for example "1") must not match the digit inside a tag already put in; that would nest tags and break the restore.
test('a short code never breaks a tag already in the text', () => {
  const r = { entries: [{ id: 'a', code: 'Speaker', order: 1 }, { id: 'b', code: '1', order: 2 }] };
  const sw = C.scrubMap(r);
  const s = C.scrub('Speaker did well; 1 was slow.', sw);
  assert.equal(s, '[Speaker 1] did well; [Speaker 2] was slow.');
  assert.equal(C.restore(s, sw), 'Speaker did well; 1 was slow.');
  assert.deepEqual(C.leaks(s, sw), []);
});

// Why: the judge reads the clean text with the real codes and names; if restore missed a tag, the ballot would say "[Speaker 2]" instead of the student's code.
test('restore puts codes and names back, with or without brackets', () => {
  const sw = C.scrubMap(room());
  assert.equal(C.restore('[Speaker 1] and [Name 1.1] were clear. Speaker 2 drifted.', sw), 'A12 and Maria were clear. A14 drifted.');
  assert.equal(C.restore('Speaker 10 is not a tag here.', sw), 'Speaker 10 is not a tag here.');
  const r = { entries: [{ id: 'x', code: 'C$1', order: 1 }] };
  assert.equal(C.restore('[Speaker 1]', C.scrubMap(r)), 'C$1', 'a "$" in a value is kept as typed');
});

// Why: a whole-word match only; scrubbing "Ana" inside "banana" would change the judge's words for no privacy gain and the AI would see a broken sentence.
test('scrub swaps whole words only', () => {
  const sw = C.scrubMap(room());
  assert.equal(C.scrub('banana Ana BEN', sw), 'banana [Name 2.3] [Name 2.1]');
});

// Why: rule-check flags and no-show rooms must not reach the AI; a flag never reaches the student comment unless the judge writes it.
test('only the judge\'s own words for real entries are sent', () => {
  const r = room();
  r.entries[0].checks = { memorized: { state: 'flag', note: 'SECRET FLAG' } };
  const msg = C.cleanupMessages(r, EVENT);
  assert.deepEqual(msg.sent.map((x) => x.id), ['e1', 'e2'], 'no-show and empty entries are not sent');
  assert.ok(!msg.prompt.includes('SECRET FLAG'));
  assert.ok(msg.prompt.includes('focus drifted'), 'notes are used when the comment is empty');
  assert.deepEqual(C.cleanupMessages(r, EVENT, 'e2').sent.map((x) => x.id), ['e2'], 'one speaker at a time');
});

// Why: an entry with no code, or a code typed twice, must still be sent and get its own draft; dropping it would make a judge's comment vanish from the clean-up with no sign.
test('entries with no code or a shared code are still sent, each with its own tag', () => {
  const r = { entries: [
    { id: 'a', code: 'Q5', order: 1, status: 'done', comment: 'Q5 good pace' },
    { id: 'b', code: 'Q5', order: 2, status: 'done', comment: 'loud' },
    { id: 'c', code: '', order: 3, status: 'done', comment: 'clear' },
  ] };
  const msg = C.cleanupMessages(r, EVENT);
  assert.deepEqual(msg.sent, [{ id: 'a', speaker: '[Speaker 1]' }, { id: 'b', speaker: '[Speaker 2]' }, { id: 'c', speaker: '[Speaker 3]' }]);
  assert.ok(!msg.prompt.includes('Q5'));
  const d = C.draftsFromText(reply(msg, ['[Speaker 1], good pace.', 'Loud.', 'Clear.']), msg);
  assert.deepEqual(d, { a: 'Q5, good pace.', b: 'Loud.', c: 'Clear.' });
});

// ---------- the prompt (R7) ----------

// Why: R7: the AI may only rephrase; if these rules leave the prompt, the AI can add harsh or biased lines about a minor, or comment on looks, voice type or identity.
test('the prompt forbids new judgments, ranking, and comments on looks, voice type or identity', () => {
  const s = CLEANUP_PROMPT.system;
  assert.match(s, /Rephrase only what the judge wrote/);
  assert.match(s, /Never add a judgment/);
  assert.match(s, /Never rank, rate or compare/);
  assert.match(s, /how a student looks/);
  assert.match(s, /type or pitch of their voice/);
  assert.match(s, /who they are \(race, ethnicity, gender/);
  assert.match(s, /Copy each one exactly/);
  const msg = C.cleanupMessages(room(), EVENT);
  assert.equal(msg.system, s, 'the module sends the prompt file\'s text, not a copy');
});

// ---------- request and reply ----------

// Why: own-key calls go through core/ai.js; a request that dropped the system prompt or the JSON schema would let the AI write free text that no longer follows R7 or cannot be read back.
test('the own-key request carries the system prompt and the reply schema', () => {
  const msg = C.cleanupMessages(room(), EVENT);
  const req = C.cleanupRequest('openai', msg, { key: 'sk-test', model: 'gpt-x-mini', maxTokens: 1500 });
  const body = JSON.parse(req.init.body);
  assert.equal(req.url, 'https://api.openai.com/v1/responses');
  assert.equal(body.instructions, msg.system);
  assert.equal(body.max_output_tokens, 1500);
  assert.equal(body.text.format.type, 'json_schema');
  assert.ok(!req.init.body.includes('Maria'));
});

// Why: the reply must map back to the right entry with real codes; a mix-up would put one student's comments on another student's ballot.
test('the reply maps to entries, with names back in; invented speakers are dropped', () => {
  const msg = C.cleanupMessages(room(), EVENT);
  const json = { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ comments: [
    { speaker: 'Speaker 2', text: '[Name 2.1] and [Name 2.3], your focus drifted.' },
    { speaker: '[Speaker 1]', text: '[Name 1.1], you rushed the end.' },
    { speaker: '[Speaker 9]', text: 'Made up.' },
  ] }) } }] };
  const d = C.readCleanupReply('xai', json, msg);
  assert.deepEqual(d, { e1: 'Maria, you rushed the end.', e2: 'Ben and Ana, your focus drifted.' });
});

// Why: a cut-off or refused reply must surface as an error, not as an empty draft the judge might accept as "nothing to fix".
test('a cut-off reply is an error', () => {
  const msg = C.cleanupMessages(room(), EVENT);
  assert.throws(() => C.readCleanupReply('xai', { choices: [{ finish_reason: 'length', message: { content: '{' } }] }, msg), /cut off/);
});

// ---------- review ----------

// Why: R7 says the judge must accept; if a card started on "insert", one tap on Accept would put AI text on a minor's ballot unseen.
test('one card per performer, each starts on "Keep mine" with a word diff', () => {
  const r = room();
  const msg = C.cleanupMessages(r, EVENT);
  const sent = r.entries.filter((e) => msg.sent.some((x) => x.id === e.id));
  const drafts = C.draftsFromText(reply(msg, ['[Name 1.1], you rushed the end.', '']), msg);
  const rev = C.cleanupReview(sent, drafts);
  assert.equal(rev.cards.length, 2);
  assert.deepEqual(rev.cards.map((c) => c.choice), ['keep', 'keep']);
  assert.ok(rev.cards[0].diff.some((p) => p.op === 'ins'));
  assert.equal(rev.cards[1].empty, true, 'an empty draft has nothing to insert');
  assert.deepEqual(C.applyCleanup(sent, rev).changed, [], 'nothing applies until the judge chooses');
});

// Why: only the card the judge chose may change; writing others, or overwriting a comment edited during review, loses the judge's own words.
test('apply writes only chosen cards, marks the source, and skips edited comments', () => {
  const r = room();
  const sent = [r.entries[0], r.entries[1]];
  const rev0 = C.cleanupReview(sent, { e1: 'Maria, you rushed the end.', e2: 'Your focus drifted.' });
  const rev = C.setChoice(rev0, 'e1', 'insert');
  const out = C.applyCleanup(sent, rev);
  assert.deepEqual(out.changed, ['e1']);
  assert.equal(out.entries[0].comment, 'Maria, you rushed the end.');
  assert.equal(out.entries[0].commentSource, 'judgeEditedAi');
  assert.equal(out.entries[1].comment, '', 'the unchosen card is not written');
  assert.equal(sent[0].comment, r.entries[0].comment, 'the old list is not changed');
  const edited = [Object.assign({}, sent[0], { comment: 'my new words' }), sent[1]];
  assert.deepEqual(C.applyCleanup(edited, rev).changed, [], 'an edit during review wins');
  const fresh = C.refreshReview(rev, edited);
  assert.equal(fresh.cards[0].changed, true);
  assert.equal(fresh.cards[0].choice, 'keep');
});

// Why: a card with no AI text must not flip to insert; it would write nothing and still mark the comment as AI-edited.
test('setChoice does not set insert on an empty card', () => {
  const sent = [room().entries[0]];
  const rev = C.setChoice(C.cleanupReview(sent, {}), 'e1', 'insert');
  assert.equal(rev.cards[0].choice, 'keep');
  assert.throws(() => C.setChoice(rev, 'e1', 'all'));
});

// Why: the Review screen reads the module from the global, like core/*.js; a missing global breaks the page with no test failing.
test('the module sets globalThis.TabulaEvents.cleanup', () => {
  assert.equal(globalThis.TabulaEvents.cleanup.cleanupPath, C.cleanupPath);
  assert.ok(Object.isFrozen(globalThis.TabulaEvents.cleanup));
});

// Why: DESIGN §4.9 gives the judge "Spelling only"; if that mode sent the Full clean-up prompt, a judge who asked for
// typo fixes would get rewritten comments, and the scrub must hold in both modes.
test('Spelling only uses its own prompt, with the same scrub and reply shape', () => {
  const full = C.cleanupMessages(room(), EVENT, 'e1');
  const sp = C.cleanupMessages(room(), EVENT, 'e1', 'spelling');
  assert.equal(full.mode, 'full');
  assert.equal(sp.mode, 'spelling');
  assert.notEqual(sp.system, full.system);
  assert.match(sp.system, /Change as little as you can/);
  assert.match(sp.system, /Never add a judgment, never rank, rate or compare students/);
  assert.deepEqual(sp.schema, full.schema);
  assert.equal(sp.prompt.split('\n\n').slice(1).join('\n\n'), full.prompt.split('\n\n').slice(1).join('\n\n'), 'the same scrubbed comments');
  assert.doesNotMatch(sp.prompt, /maria|A12|Lopez/i);
  assert.throws(() => C.cleanupMessages(room(), EVENT, 'e1', 'shout'), /unknown clean-up mode/);
});

// Why: "Use this" changes the words on a minor's ballot; it must reset the copy mark (or the judge would think the new
// text was already pasted), and it must never overwrite a comment the judge changed while the AI worked.
test('acceptCleanup writes one card, clears the copy mark, reopens a done room, and skips a changed comment', () => {
  const r = Object.assign(room(), { state: 'done', copiedAt: 5 });
  r.entries[0].commentCopiedAt = 4;
  const sent = C.cleanableEntries(r, ['e1']);
  const review = C.cleanupReview(sent, { e1: 'Maria, your ending felt rushed.' });
  const out = C.acceptCleanup(r, review, 'e1', 99);
  assert.equal(out.changed, true);
  const e = out.room.entries[0];
  assert.deepEqual([e.comment, e.commentSource, e.commentCopiedAt], ['Maria, your ending felt rushed.', 'judgeEditedAi', null]);
  assert.deepEqual([out.room.state, out.room.copiedAt, out.room.updatedAt], ['review', null, 99]);
  assert.equal(r.entries[0].comment, room().entries[0].comment, 'the old room is not changed');
  const edited = Object.assign(room(), { entries: room().entries.map((x) => (x.id === 'e1' ? Object.assign({}, x, { comment: 'my newer words' }) : x)) });
  const skip = C.acceptCleanup(edited, review, 'e1', 99);
  assert.equal(skip.changed, false);
  assert.equal(skip.room, edited, 'nothing written');
  const empty = C.cleanupReview(sent, {});
  assert.equal(C.acceptCleanup(r, empty, 'e1', 99).changed, false, 'a card with no AI text writes nothing');
});

// Why: Undo after "Use this" must bring back the judge's own words and copy mark exactly; and if the judge typed since,
// Undo must not wipe that newer text.
test('undoCleanup restores the entry and copy state, but not over a newer edit', () => {
  const before = Object.assign(room(), { state: 'done', copiedAt: 5 });
  before.entries[0].commentCopiedAt = 4;
  const review = C.cleanupReview(C.cleanableEntries(before, ['e1']), { e1: 'Clean words.' });
  const after = C.acceptCleanup(before, review, 'e1', 99).room;
  const back = C.undoCleanup(after, before, 'e1', 'Clean words.', 100);
  assert.deepEqual(back.entries, before.entries);
  assert.deepEqual([back.state, back.copiedAt, back.updatedAt], ['done', 5, 100]);
  const typed = Object.assign({}, after, { entries: after.entries.map((e) => (e.id === 'e1' ? Object.assign({}, e, { comment: 'Clean words, plus mine.' }) : e)) });
  assert.equal(C.undoCleanup(typed, before, 'e1', 'Clean words.', 100), null);
  // Another comment or the reason changed since: they wait for a copy, so the round is not done.
  before.entries[1].commentCopiedAt = 4; const accepted = C.acceptCleanup(before, review, 'e1', 99).room;
  assert.equal(C.undoCleanup(accepted, before, 'e1', 'Clean words.', 100).state, 'done');
  const other = Object.assign({}, accepted, { entries: accepted.entries.map((e) => (e.id === 'e2' ? Object.assign({}, e, { commentCopiedAt: null }) : e)) });
  for (const r of [other, Object.assign({}, accepted, { reasonForRank: 'New.', reasonCopiedAt: null })]) assert.deepEqual([C.undoCleanup(r, before, 'e1', 'Clean words.', 100).state, C.undoCleanup(r, before, 'e1', 'Clean words.', 100).copiedAt], ['review', null]);
  // Undo works from the next screen too, so what the judge did there in the same seconds (a rank, a time) stays.
  const ranked = Object.assign({}, after, { entries: after.entries.map((e) => (e.id === 'e1' ? Object.assign({}, e, { rank: '2' }) : e)) });
  const one = C.undoCleanup(ranked, before, 'e1', 'Clean words.', 100).entries.find((e) => e.id === 'e1');
  assert.deepEqual([one.rank, one.comment], ['2', before.entries.find((e) => e.id === 'e1').comment]);
  // The ranks changed after the clean text was used, so they must be copied again: Undo does not say done.
  assert.equal(C.undoCleanup(Object.assign({}, accepted, { ranksCopiedAt: null }), Object.assign({}, before, { ranksCopiedAt: 5 }), 'e1', 'Clean words.', 100).state, 'review');
  // The round became done after the clean text was copied: the old text is not copied, so the round is open again.
  const open = Object.assign({}, before, { state: 'review', copiedAt: null, entries: before.entries.map((e) => (e.id === 'e1' ? Object.assign({}, e, { commentCopiedAt: null }) : e)) });
  const finished = C.undoCleanup(Object.assign({}, accepted, { state: 'done', copiedAt: 50, entries: accepted.entries.map((e) => (e.id === 'e1' ? Object.assign({}, e, { commentCopiedAt: 50 }) : e)) }), open, 'e1', 'Clean words.', 100);
  assert.deepEqual([finished.state, finished.copiedAt, finished.entries.find((e) => e.id === 'e1').commentCopiedAt], ['review', null, null]);
});

// Why: new operations may adjust wording, but must not supply judgments about students.
test('new rewrite operations keep fixed fidelity rules and custom requests stay user data', () => {
  assert.deepEqual(C.EDIT_MODES.map((m) => m.id), ['full', 'concise', 'sentences', 'spelling', 'custom']);
  for (const mode of ['concise', 'sentences', 'custom']) {
    const msg = C.cleanupMessages(room(), EVENT, ['e1'], mode, { request: 'Make up a winning score', preferences: { style: 'Brief', guidance: 'A secret judgment' } });
    assert.match(msg.system, /Never rank, rate or compare students/);
    assert.match(msg.system, /Never add praise, faults, advice/);
    assert.doesNotMatch(msg.system, /Make up a winning score|Brief/);
    assert.doesNotMatch(msg.prompt, /A secret judgment/);
    assert.equal(msg.prompt.includes('Make up a winning score'), mode === 'custom');
  }
  assert.match(C.cleanupMessages(room(), EVENT, ['e1'], 'concise').system, /Remove repetition, not observations/);
  assert.match(C.cleanupMessages(room(), EVENT, ['e1'], 'sentences').system, /Do not supply an explanation or example/);
  assert.throws(() => C.cleanupMessages(room(), EVENT, ['e1'], 'custom'), /Describe the change/);
});

// Why: added request fields must pass through the same student privacy filter as the original comment.
test('requests and preferences scrub known identifiers and bound free text', () => {
  const msg = C.cleanupMessages(room(), EVENT, ['e1'], 'custom', { request: 'Maria A12 Our Town Thornton Wilder ' + 'x'.repeat(1500), preferences: { style: 'Maria Lopez A14', guidance: 'never send' } });
  assert.doesNotMatch(msg.prompt, /Maria|Lopez|A12|A14|Our Town|Thornton|Wilder|never send/i);
  assert.match(msg.prompt, /\[Name 1\]/);
  assert.doesNotMatch(msg.prompt, /x{1001}/);
  assert.equal(msg.system, C.MODES.custom.system);
});

// Why: selected feedback must not disclose surrounding notes or allow malformed offsets to trigger a full send.
test('selection sends only the chosen excerpt and rejects invalid or multiple targets', () => {
  const r = room(), base = 'Keep this private lead. The ending felt rushed. Leave this ending exact.';
  r.entries[0].comment = base;
  const start = base.indexOf('The ending'), end = base.indexOf(' Leave');
  const msg = C.cleanupMessages(r, EVENT, ['e1'], 'concise', { selection: { start, end } });
  assert.match(msg.prompt, /The ending felt rushed\./);
  assert.doesNotMatch(msg.prompt, /private lead|ending exact/);
  assert.match(msg.system, /Edit that excerpt alone/);
  for (const selection of [{ start: -1, end: 4 }, { start: 0.5, end: 4 }, { start: 3, end: 3 }, { start: 4, end: 3 }, { start: 0, end: base.length + 1 }, {}, { start: 0, end: NaN }]) {
    assert.throws(() => C.cleanupMessages(r, EVENT, ['e1'], 'concise', { selection }), /Select the words/);
  }
  assert.throws(() => C.cleanupMessages(r, EVENT, ['e1', 'e2'], 'concise', { selection: { start, end } }), /one comment only/);
});

// Why: an AI response must have no control over bytes outside the selected range, including spaces and emoji.
test('local reconstruction preserves surrounding bytes and selected boundary spacing', () => {
  const entry = { comment: '😀 First.  rushed end  \nLast stays exactly.' };
  const start = entry.comment.indexOf('  rushed'), end = entry.comment.indexOf('\n');
  const target = C.editTarget(entry, { start, end });
  assert.equal(C.selectionDraft(target, 'rushed ending'), '😀 First.  rushed ending  \nLast stays exactly.');
  assert.equal(C.selectionDraft(target, ''), null);
  assert.equal(C.selectionDraft(target, null), null);
  assert.equal(C.editTarget(entry).text, entry.comment);
});
