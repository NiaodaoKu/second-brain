import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleChat } from '../api/_lib/chat.js';
import { createTtlCache } from '../api/_lib/admin.js';

const NOW = new Date('2026-11-06T04:00:00Z');
const MODEL = 'gemini-3.1-flash-lite';
const reply = obj => ({ text: JSON.stringify(obj) });
const intent = action => reply({ action, confidence: 0.9, needs_expansion: false });
const organized = { category: '全新分類', title: '標題', organized_content: '內容' };

function fakeDb() {
  const store = new Map();
  return {
    store,
    collection: name => ({ doc: id => ({ path: `${name}/${id}` }) }),
    runTransaction: async fn => fn({
      get: async ref => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
      set: (ref, data) => { store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); },
    }),
  };
}

function makeDeps(handler, overrides = {}) {
  const calls = { gemini: [], saveNote: [], saveReminder: [] };
  const deps = {
    verifyIdToken: async () => ({ uid: 'uid-1', email: 'a@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }),
    isAllowedEmail: async () => true,
    db: fakeDb(),
    gemini: async params => { calls.gemini.push(params); return handler(params, calls.gemini.length); },
    getDailyLimit: async () => 50,
    getUserCategories: async () => ['工作', '其他'],
    getUserTags: async () => ['工作'],
    getUserNotes: async () => [{ id: 'n1', category: '工作', summary: 's', content: 'c', message_url: null }],
    saveNote: async note => { calls.saveNote.push(note); return 'note-1'; },
    saveReminder: async r => { calls.saveReminder.push(r); },
    newId: () => 'rem-1',
    now: () => NOW,
    nowTaipeiIso: () => '2026-11-06T12:00:00+08:00',
    ...overrides,
  };
  return { deps, calls };
}

const chat = (deps, body) => handleChat({ authHeader: 'Bearer good', body }, deps);

beforeEach(t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

test('save note: intent + organize both use 3.1 and only two Gemini calls are made', async () => {
  const { deps, calls } = makeDeps(params => (params.config ? intent('SAVE_NOTE') : reply(organized)));
  const res = await chat(deps, { text: '記一下' });
  assert.equal(res.body.type, 'note_saved');
  assert.equal(res.body.note.category, '全新分類');
  assert.equal(calls.gemini.length, 2);
  assert.ok(calls.gemini.every(p => p.model === MODEL));
});

test('reminder and query paths use 3.1 for every Gemini call', async () => {
  const reminder = makeDeps(params => (params.config ? intent('REMINDER') : reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' })));
  assert.equal((await chat(reminder.deps, { text: '提醒我開會' })).body.type, 'reminder_set');
  assert.ok(reminder.calls.gemini.length === 2 && reminder.calls.gemini.every(p => p.model === MODEL));

  const query = makeDeps(params => (params.config ? intent('QUERY_BRAIN') : reply({ found: true, reply: 'r', referencedNoteIds: ['n1'] })));
  assert.equal((await chat(query.deps, { text: '問題' })).body.type, 'answer');
  assert.ok(query.calls.gemini.length === 2 && query.calls.gemini.every(p => p.model === MODEL));
});

test('quota check runs while intent classification is in flight', async () => {
  const order = [];
  const { deps } = makeDeps(async () => { order.push('gemini-start'); await new Promise(r => setTimeout(r, 30)); order.push('gemini-end'); return intent('UNKNOWN'); }, {
    getDailyLimit: async () => { order.push('quota'); return 50; },
  });
  const res = await chat(deps, { text: '哈囉' });
  assert.equal(res.body.type, 'clarify');
  assert.deepEqual(order, ['gemini-start', 'quota', 'gemini-end']);
});

test('quota denied while intent runs returns 429 and never saves', async () => {
  const { deps, calls } = makeDeps(async () => { await new Promise(r => setTimeout(r, 20)); return intent('SAVE_NOTE'); }, { getDailyLimit: async () => 1 });
  await deps.db.runTransaction(async tx => tx.set({ path: 'usage/uid-1_2026-11-06' }, { count: 1 }));
  const res = await chat(deps, { text: '記一下' });
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'quota_exceeded');
  await new Promise(r => setTimeout(r, 50));
  assert.equal(calls.saveNote.length, 0);
  assert.equal(calls.gemini.length, 1);
});

test('quota lookup failure while intent runs returns 503', async () => {
  const { deps, calls } = makeDeps(async () => intent('SAVE_NOTE'), { getDailyLimit: async () => { throw new Error('boom'); } });
  const res = await chat(deps, { text: '記一下' });
  assert.deepEqual(res, { status: 503, body: { error: 'quota_unavailable', retryable: true } });
  assert.equal(calls.saveNote.length, 0);
});

test('timing is attached as non-enumerable data without user content', async t => {
  const { deps } = makeDeps(params => (params.config ? intent('SAVE_NOTE') : reply(organized)));
  const logged = [];
  t.mock.method(console, 'log', (...args) => logged.push(args));
  const res = await chat(deps, { text: '機密內容ABC' });
  for (const key of ['auth', 'quota', 'intent', 'quotaIntent', 'read', 'gemini', 'save']) assert.equal(typeof res.timing[key], 'number', key);
  const line = logged.find(args => args[0] === '[chat timing]');
  assert.ok(line);
  assert.ok(!JSON.stringify(line).includes('機密內容ABC'));
});

test('ttl cache: caches within ttl, expires, deletes, and does not cache failures', async () => {
  let time = 0;
  const cache = createTtlCache(1000, () => time);
  let loads = 0;
  const load = async () => ++loads;
  assert.equal(await cache.get('k', load), 1);
  assert.equal(await cache.get('k', load), 1);
  time = 999;
  assert.equal(await cache.get('k', load), 1);
  time = 1001;
  assert.equal(await cache.get('k', load), 2);
  cache.delete('k');
  assert.equal(await cache.get('k', load), 3);
  assert.equal(await cache.get('neg', async () => false), false);
  assert.equal(await cache.get('neg', async () => true), false, 'negative results are cached too');
  await assert.rejects(cache.get('bad', async () => { throw new Error('x'); }), /x/);
  assert.equal(await cache.get('bad', async () => 'ok'), 'ok');
});

test('over-quota user is blocked without any Gemini call for 60 seconds', async () => {
  const { handleChat } = await import('../api/_lib/chat.js');
  let now = new Date('2026-11-06T04:00:00Z');
  const store = new Map();
  let geminiCalls = 0;
  const deps = {
    verifyIdToken: async () => ({ uid: 'u-q', email: 'q@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }),
    isAllowedEmail: async () => true,
    db: {
      collection: name => ({ doc: id => ({ path: `${name}/${id}` }) }),
      runTransaction: async fn => fn({
        get: async ref => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
        set: (ref, data) => { store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); },
      }),
    },
    gemini: async () => { geminiCalls++; return { text: JSON.stringify({ action: 'UNKNOWN', confidence: 1, needs_expansion: false }) }; },
    getDailyLimit: async () => 1,
    now: () => now,
  };
  const ask = () => handleChat({ authHeader: 'Bearer t', body: { text: '你好' } }, deps);
  assert.equal((await ask()).status, 200);
  assert.equal((await ask()).status, 429);
  const callsAfterFirstDenial = geminiCalls;
  assert.equal((await ask()).status, 429);
  assert.equal(geminiCalls, callsAfterFirstDenial);
  now = new Date(now.getTime() + 61_000);
  assert.equal((await ask()).status, 429);
  assert.equal(geminiCalls, callsAfterFirstDenial + 1);
});
