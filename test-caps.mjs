// Test helper: what the server says about AI for the person on the page (GET /api/v1/me/capabilities). AI is off unless
// a live record allows it, so a test that needs AI on uses one of these. Not part of the app.
import { readFileSync } from 'node:fs';
import './core/policy.js';

const P = globalThis.TabulaCore.policy;
const HOUR = 3600e3;

// A record as the server sends it. features: the keys that are on (all paid by the judge); over: other fields.
export function serverRecord(product, features, { now = Date.now(), ...over } = {}) {
  return { v: 2, product, edition: 'judge', subject: { role: 'judge', programId: null, managed: false },
    features: Object.fromEntries(features.map((f) => [f, { payer: 'self' }])), aiSetup: true, account: { plan: 'free', hosted: false }, issuedAt: now - 1000, expiresAt: now + HOUR, ...over };
}
export const DEBATE_FEATURES = Object.freeze(['transcription', 'aiFlow', 'liveEval', 'analysis', 'ballotDraft']);
export const EVENTS_FEATURES = Object.freeze(['ballotDraft', 'analysis']);
export const debateRecord = (over) => serverRecord('debate', DEBATE_FEATURES, over);
export const eventsRecord = (over) => serverRecord('events', EVENTS_FEATURES, over);

// The Speech Events gate for a judge whose own rounds the server allows, at the time now.
export const eventsGate = (now = Date.now()) => P.gateFor({ record: P.parseCaps(eventsRecord({ now }), { product: 'events', featureKeys: [...EVENTS_FEATURES] }), live: true, programId: null, now });
// The request door, open for that judge (online unless said otherwise).
export const eventsDoor = (online = () => true) => { const gate = eventsGate(); return P.createAiDoor({ gate: () => gate, online }); };

// For a browser test: answers the account server's two reads. caps: a record, a status number, or null (signed out).
// The profile says signed in whenever caps is not null or 401. Returns the list of capabilities calls.
export async function answerAccount(target, caps, { profile = { displayName: 'Test Judge', paradigm: '', programs: [] } } = {}) {
  const calls = [];
  const out = caps === null || caps === 401;
  const reply = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await target.route('**/api/v1/me/profile*', (route) => (out ? reply(route, 401, { error: 'signed_out' }) : reply(route, 200, profile)));
  await target.route('**/api/v1/me/capabilities*', (route) => {
    calls.push(route.request().url());
    const now = typeof caps === 'function' ? caps(route.request()) : caps;
    if (now === null) return reply(route, 401, { error: 'signed_out' });
    return typeof now === 'number' ? reply(route, now, { error: 'test' }) : reply(route, 200, now);
  });
  return calls;
}
export const fixtureFile = () => JSON.parse(readFileSync(new URL('./fixtures/platform-v2.json', import.meta.url), 'utf8'));
