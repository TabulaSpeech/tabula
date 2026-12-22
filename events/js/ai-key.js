// Speech Events: the judge's own AI key (see ARCHITECTURE.md). The key stays on this device. This file keeps the
// key, picks a cheap model from the provider's live list, and makes the one clean-up call.
//
// Why here and not debate's js/ai.js callAI: the events page must not load debate files, and callAI also runs the
// hosted path, the subscription helper, the demo and debate's name swap. The shared parts it needs (providers, model
// picks, requests, replies, the key store) are already in core/ai.js; this file is only the events glue around them.
//
// No DOM. fetch, the two stores and online() are passed in, so Node tests run it with a fake provider.
// Every request starts at the door (core/policy.js createAiDoor), which asks what the server allows now. Without a door,
// or with it shut, no request leaves the browser. A stored key stays stored, and forget() always works.
import { PROVIDERS, detectProvider, modelsRequest, modelIds, pickModel, chatModels, retryOnce404, createKeyStore, outputCap } from '../../core/ai.js';
import { FEATURE, cleanupRequest, readCleanupReply } from './cleanup.js';
import { ROOM_FEATURE, comparisonRequest, readComparisonReply } from './room-comparison.js';
import { PREFIX } from './store.js';

export const KEYS_KEY = PREFIX + 'aiKeys.v1';
export const MODELS_KEY = PREFIX + 'aiModels.v1';
// A clean-up reply is a few short comments. The cap stops a runaway reply from billing the judge for thousands of tokens.
export const CAPS = Object.freeze({ routine: 2000 });
const TIMEOUT_MS = 60000;

// One error with plain words for the judge (DESIGN.md §1: say what happened and what to do). kind: 'off' | 'offline' |
// 'rejected' | 'busy' | 'noModel' | 'reply' | 'failed'. The provider's own words go to the console only.
export function aiError(kind, provider) {
  const name = PROVIDERS[provider] ? PROVIDERS[provider].short : 'The AI';
  const words = {
    off: 'This is not available now. Your comment is safe.',
    offline: 'You are offline. Clean-up needs the internet. Your comment is safe.',
    rejected: name + ' did not accept the key. Forget it, then connect a new one.',
    busy: name + ' is busy or out of credit. Try again in a minute.',
    noModel: 'This ' + name + ' key has no low-cost model that can do this. Try a key from another company.',
    reply: name + ' sent a reply Tabula could not read. Try again.',
    failed: 'The clean-up did not work. Your comment is safe. Try again.',
  };
  return Object.assign(new Error(words[kind] || words.failed), { kind });
}
// The error kind for an HTTP status from a provider. The debate app maps statuses in logic/rules.js classifyAIError with its
// own, longer list; a shared status-to-kind rule (no words) is a candidate for core/ai.js when E14 adds hosted calls.
export const statusKind = (status) => (status === 401 || status === 403 ? 'rejected' : status === 429 || status >= 500 ? 'busy' : 'failed');

// o: { local (the events store), session (a store over sessionStorage), door (createAiDoor; none = always shut), fetch, online () -> boolean, policy (core/policy.js) }.
export function createOwnKey(o) {
  const keyStore = createKeyStore({ name: KEYS_KEY, local: o.local, session: o.session });
  let keys = keyStore.load();
  // One key at a time: the first saved provider.
  const provider = () => Object.keys(PROVIDERS).find((p) => keys[p]) || null;
  const models = () => o.local.get(MODELS_KEY, {}) || {};

  const allows = (feature) => Boolean(o.door && o.door.allows({ feature, own: true }));
  // The one place this app starts an AI request. feature: the tool's key, or 'any' for the model list a key is checked with.
  async function send(feature, req, signal) {
    if (!allows(feature)) throw aiError(o.online() ? 'off' : 'offline');
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try { return await o.door.start({ feature, own: true }, () => o.fetch(req.url, Object.assign({}, req.init, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout }))); }
    catch (err) { if (signal && signal.aborted) throw err; console.warn('AI call failed:', err); throw aiError(o.online() ? 'failed' : 'offline'); }
  }

  // The provider's live model list, and the cheap routine model from it (core/ai.js pickModel: never a premium one).
  async function listModels(p, key) {
    const res = await send('any', modelsRequest(p, key));
    if (!res.ok) throw aiError(statusKind(res.status), p);
    const ids = modelIds(p, await res.json().catch(() => ({})));
    const id = pickModel(p, ids, 'ai');
    if (!id) { console.warn('No low-cost chat model in the list:', chatModels(p, ids)); throw aiError('noModel', p); }
    return id;
  }
  function saveModel(p, id) { const m = models(); if (id) m[p] = id; else delete m[p]; o.local.set(MODELS_KEY, m); }
  async function modelFor(p) { const m = models()[p]; if (m) return m; const id = await listModels(p, keys[p]); saveModel(p, id); return id; }

  // One transport for wording edits and read-only room reviews. Each keeps its own task gate and reply reader.
  async function request(gate, feature, msg, signal, build, read, cap) {
    const check = () => {
      if (!gate || !o.policy.canUse(gate, feature)) throw aiError('failed');
      if (o.online() && !allows(feature)) throw aiError('off');
      signal?.throwIfAborted();
    };
    check();
    const p = provider();
    if (!p) throw aiError('rejected');
    if (!o.online()) throw aiError('offline', p);
    const res = await retryOnce404(async () => {
      check();
      const model = await modelFor(p);
      check();
      return send(feature, build(p, msg, { key: keys[p], model, maxTokens: cap }), signal);
    }, () => saveModel(p, null));
    if (!res.ok) { console.warn('AI call:', res.status, await res.text().catch(() => '')); throw aiError(statusKind(res.status), p); }
    const json = await res.json().catch(() => null);
    check();
    try { return read(p, json, msg); }
    catch (err) { console.warn('AI reply:', err); throw aiError('reply', p); }
  }

  return Object.freeze({
    provider,
    hasKey: () => Boolean(provider()),
    providerName: () => (provider() ? PROVIDERS[provider()].name : ''),
    remembered: () => keyStore.hasSaved(),
    // A backup restore changes storage without closing the tab, so refresh the in-memory key without a provider call.
    reloadFromStore() { keys = keyStore.load(); },
    // Checks a pasted key against the provider (its model list), then keeps it. Returns the provider id.
    // remember: keep it on this device; else only in this tab (ARCHITECTURE.md §11: not remembered by default).
    async connect(raw, remember) {
      const key = String(raw || '').trim();
      const p = detectProvider(key);
      if (!p) throw Object.assign(new Error('This does not look like an API key from Anthropic, OpenAI, Google, xAI or OpenRouter.'), { kind: 'format' });
      if (!o.online()) throw aiError('offline');
      const id = await listModels(p, key);
      keys = { [p]: key };
      if (!keyStore.save(keys, remember)) throw Object.assign(new Error('This browser did not save the key.'), { kind: 'failed' });
      saveModel(p, id);
      return p;
    },
    forget({ memoryOnly = false } = {}) { keys = {}; if (!memoryOnly) { keyStore.save({}, false); o.local.del(MODELS_KEY); } },
    // The clean-up call. gate: the AI gate for this screen, checked again here so no path can call with the feature off
    // (AI-POLICY.md §3b R4). msg: cleanupMessages(...). Returns the drafts { [entryId]: text }.
    async cleanup(gate, msg, { signal } = {}) {
      return request(gate, FEATURE, msg, signal, cleanupRequest, readCleanupReply, outputCap('routine', CAPS));
    },
    async compareRoom(gate, msg, { signal } = {}) {
      if (!gate || !o.policy.setupAllowed(gate)) throw aiError('failed');
      return request(gate, ROOM_FEATURE, msg, signal, comparisonRequest, readComparisonReply, 4000);
    },
  });
}

