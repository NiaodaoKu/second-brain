import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleChat } from '../api/_lib/chat.js';
import { createHandler } from '../api/chat.js';
import { sendChat } from '../src/chatApi.js';

const NOW = new Date('2026-11-06T04:00:00Z');
const AUTH = 'Bearer good';
const reply = obj => ({ text: JSON.stringify(obj) });
const intent = action => reply({ action, confidence: 0.9, needs_expansion: false });
const organized = { category: '工作', title: '週會重點', organized_content: '- 週五交報告' };
const b64 = n => Buffer.alloc(n, 1).toString('base64');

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

function makeDeps(overrides = {}) {
  const queue = [];
  const deps = {
    verifyIdToken: async token => {
      if (token !== 'good') throw Object.assign(new Error('bad'), { code: 'auth/argument-error' });
      return { uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    db: fakeDb(),
    gemini: async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      if (!next) throw new Error('unexpected gemini call');
      return next;
    },
    getDailyLimit: async () => 50,
    getUserCategories: async () => ['工作', '其他'],
    getUserTags: async () => ['工作'],
    getUserNotes: async () => [],
    findExisting: async () => null,
    saveNote: async () => 'note-1',
    saveReminder: async () => {},
    newId: () => 'rem-1',
    now: () => NOW,
    nowTaipeiIso: () => '2026-11-06T12:00:00+08:00',
    ...overrides,
  };
  return { deps, queue };
}

function track() {
  const events = [];
  return { events, onProgress: e => events.push(e) };
}

beforeEach(t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

test('onProgress fires once with SAVE_NOTE after intent resolves, before the note is saved', async () => {
  const { events, onProgress } = track();
  let seenAtSave;
  const { deps, queue } = makeDeps({ saveNote: async () => { seenAtSave = events.length; return 'note-1'; } });
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = await handleChat({ authHeader: AUTH, body: { text: '週五要交報告' }, onProgress }, deps);
  assert.equal(res.body.type, 'note_saved');
  assert.deepEqual(events, [{ action: 'SAVE_NOTE' }]);
  assert.equal(seenAtSave, 1);
});

test('onProgress can also come from deps', async () => {
  const { events, onProgress } = track();
  const { deps, queue } = makeDeps({ onProgress });
  queue.push(intent('SAVE_NOTE'), reply(organized));
  await handleChat({ authHeader: AUTH, body: { text: '週五要交報告' } }, deps);
  assert.deepEqual(events, [{ action: 'SAVE_NOTE' }]);
});

test('onProgress fires with REMINDER for reminders', async () => {
  const { events, onProgress } = track();
  const { deps, queue } = makeDeps();
  queue.push(intent('REMINDER'), reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' }));
  const res = await handleChat({ authHeader: AUTH, body: { text: '明天十點提醒我開會' }, onProgress }, deps);
  assert.equal(res.body.type, 'reminder_set');
  assert.deepEqual(events, [{ action: 'REMINDER' }]);
});

test('onProgress fires with QUERY_BRAIN for queries', async () => {
  const { events, onProgress } = track();
  const { deps, queue } = makeDeps();
  queue.push(intent('QUERY_BRAIN'), reply({ found: false, reply: '沒有', referencedNoteIds: [] }));
  await handleChat({ authHeader: AUTH, body: { text: '我喜歡什麼咖啡？' }, onProgress }, deps);
  assert.deepEqual(events, [{ action: 'QUERY_BRAIN' }]);
});

test('onProgress fires for explicit mode right after quota passes', async () => {
  const { events, onProgress } = track();
  const { deps, queue } = makeDeps();
  queue.push(reply(organized));
  await handleChat({ authHeader: AUTH, body: { text: 'x', mode: 'SAVE_NOTE' }, onProgress }, deps);
  assert.deepEqual(events, [{ action: 'SAVE_NOTE' }]);
});

test('onProgress fires immediately for attachment saves, before organizing', async () => {
  const { events, onProgress } = track();
  let seenAtGemini;
  const { deps } = makeDeps({ gemini: async () => { seenAtGemini = events.length; return reply(organized); } });
  const attachment = { kind: 'pdf', mimeType: 'application/pdf', data: b64(100), name: 'a.pdf' };
  const res = await handleChat({ authHeader: AUTH, body: { text: '', attachment }, onProgress }, deps);
  assert.equal(res.body.type, 'note_saved');
  assert.deepEqual(events, [{ action: 'SAVE_NOTE' }]);
  assert.equal(seenAtGemini, 1);
});

test('onProgress is not called for clarify, classification failure or vague reference', async () => {
  const setups = [
    { text: '哈囉', gemini: [intent('UNKNOWN')] },
    { text: '哈囉', gemini: [{ text: 'not json' }, { text: 'not json' }, { text: 'not json' }, { text: 'not json' }] },
    { text: '那個…上次說的那個', gemini: [] },
  ];
  for (const setup of setups) {
    const { events, onProgress } = track();
    const { deps, queue } = makeDeps();
    queue.push(...setup.gemini);
    const res = await handleChat({ authHeader: AUTH, body: { text: setup.text }, onProgress }, deps);
    assert.equal(res.body.type, 'clarify');
    assert.deepEqual(events, []);
  }
});

test('onProgress is not called for 401, 400, 429 or dedupe hits', async () => {
  const cases = [];
  {
    const { events, onProgress } = track();
    const { deps } = makeDeps();
    const res = await handleChat({ authHeader: 'Bearer bad', body: { text: 'x', mode: 'SAVE_NOTE' }, onProgress }, deps);
    cases.push([res.status, 401, events]);
  }
  {
    const { events, onProgress } = track();
    const { deps } = makeDeps();
    const res = await handleChat({ authHeader: AUTH, body: { text: '', mode: 'SAVE_NOTE' }, onProgress }, deps);
    cases.push([res.status, 400, events]);
  }
  {
    const { events, onProgress } = track();
    const { deps, queue } = makeDeps({ getDailyLimit: async () => 0 });
    queue.push(intent('SAVE_NOTE'));
    const res = await handleChat({ authHeader: AUTH, body: { text: '週五要交報告' }, onProgress }, deps);
    cases.push([res.status, 429, events]);
  }
  {
    const { events, onProgress } = track();
    const { deps } = makeDeps({ findExisting: async () => ({ kind: 'note', note: { id: 'n' } }) });
    const res = await handleChat({ authHeader: AUTH, body: { text: 'x', requestId: 'req-12345678' }, onProgress }, deps);
    assert.equal(res.body.duplicate, true);
    cases.push([res.status, 200, events]);
  }
  for (const [got, want, events] of cases) {
    assert.equal(got, want);
    assert.deepEqual(events, []);
  }
});

test('a throwing onProgress does not break the chat', async () => {
  const { deps, queue } = makeDeps();
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = await handleChat({ authHeader: AUTH, body: { text: '週五要交報告' }, onProgress: () => { throw new Error('x'); } }, deps);
  assert.equal(res.body.type, 'note_saved');
});

function streamRes() {
  const res = {
    headers: {}, writes: [], flushed: 0, ended: false,
    setHeader: (k, v) => { res.headers[k.toLowerCase()] = v; },
    write: c => { res.writes.push(c); },
    flush: () => { res.flushed++; },
    end: v => { if (v !== undefined) res.writes.push(v); res.ended = true; },
  };
  return res;
}
const post = (deps, body, res) => createHandler(deps)({ method: 'POST', headers: { authorization: AUTH }, body }, res);

test('HTTP adapter stream:true writes progress then final line and ends', async () => {
  const { deps, queue } = makeDeps();
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = streamRes();
  await post(deps, { text: '週五要交報告', stream: true }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/x-ndjson; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['server-timing'], undefined);
  assert.ok(res.flushed >= 1);
  assert.ok(res.ended);
  const lines = res.writes.join('').split('\n');
  assert.equal(lines.pop(), '');
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), { type: 'progress', action: 'SAVE_NOTE' });
  const final = JSON.parse(lines[1]);
  assert.equal(final.type, 'final');
  assert.equal(final.status, 200);
  assert.equal(final.body.type, 'note_saved');
});

test('HTTP adapter stream:true accepts a string body and carries failures in the final line', async () => {
  const { deps, queue } = makeDeps({ saveNote: async () => { throw new Error('db'); } });
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = streamRes();
  await post(deps, JSON.stringify({ text: '週五要交報告', stream: true }), res);
  const lines = res.writes.join('').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines[1], { type: 'final', status: 503, body: { error: 'save_failed', retryable: true } });
});

test('HTTP adapter stream:true with early error responds with normal JSON status', async () => {
  const { deps } = makeDeps();
  const res = streamRes();
  await post(deps, { text: '', stream: true }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(JSON.parse(res.writes.join('')), { error: 'invalid_request' });
});

test('HTTP adapter stream:true with clarify (no progress) responds with normal JSON', async () => {
  const { deps, queue } = makeDeps();
  queue.push(intent('UNKNOWN'));
  const res = streamRes();
  await post(deps, { text: '哈囉', stream: true }, res);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(JSON.parse(res.writes.join('')).type, 'clarify');
  assert.ok(res.headers['server-timing']);
});

test('HTTP adapter without stream keeps JSON path and Server-Timing', async () => {
  const { deps, queue } = makeDeps();
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = streamRes();
  await post(deps, { text: '週五要交報告' }, res);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.ok(res.headers['server-timing']);
  assert.equal(res.writes.length, 1);
  assert.equal(JSON.parse(res.writes[0]).type, 'note_saved');
});

const enc = new TextEncoder();
function ndjsonRes(chunks, { breakAfter = false } = {}) {
  let i = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: k => (k.toLowerCase() === 'content-type' ? 'application/x-ndjson; charset=utf-8' : null) },
    body: {
      getReader: () => ({
        read: async () => {
          if (i < chunks.length) return { done: false, value: typeof chunks[i] === 'string' ? enc.encode(chunks[i++]) : chunks[i++] };
          if (breakAfter) throw new TypeError('network error');
          return { done: true };
        },
      }),
    },
    json: async () => { throw new Error('should not parse json'); },
  };
}
const progressLine = JSON.stringify({ type: 'progress', action: 'SAVE_NOTE' });
const finalLine = (status, body) => JSON.stringify({ type: 'final', status, body });
const run = (fetchImpl, extra = {}) => sendChat({ text: 'hi', getToken: async () => 'tok', fetchImpl, ...extra });

test('client sends stream:true only when onProgress is given', async () => {
  const bodies = [];
  const fetchImpl = async (u, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ type: 'answer' }) }; };
  await run(fetchImpl);
  await run(fetchImpl, { onProgress: () => {} });
  assert.equal(bodies[0].stream, undefined);
  assert.equal(bodies[1].stream, true);
});

test('client parses NDJSON, calls onProgress and maps the final line', async () => {
  const events = [];
  const note = { id: 'n1' };
  const r = await run(async () => ndjsonRes([`${progressLine}\n${finalLine(200, { type: 'note_saved', note, quota: { used: 1 } })}\n`]), { onProgress: e => events.push(e) });
  assert.deepEqual(events, [{ type: 'progress', action: 'SAVE_NOTE' }]);
  assert.deepEqual(r, { kind: 'note_saved', note, quota: { used: 1 } });
});

test('client handles chunks split inside lines and inside multibyte characters', async () => {
  const events = [];
  const bytes = enc.encode(`${progressLine}\n${finalLine(200, { type: 'note_saved', note: { id: '筆記' } })}\n`);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 7) chunks.push(bytes.slice(i, i + 7));
  const r = await run(async () => ndjsonRes(chunks), { onProgress: e => events.push(e) });
  assert.equal(events.length, 1);
  assert.equal(r.kind, 'note_saved');
  assert.equal(r.note.id, '筆記');
});

test('client reads a final line without trailing newline', async () => {
  const r = await run(async () => ndjsonRes([progressLine, `\n${finalLine(200, { type: 'note_saved', note: {} })}`]), { onProgress: () => {} });
  assert.equal(r.kind, 'note_saved');
});

test('client maps non-200 final lines like normal responses', async () => {
  const r = await run(async () => ndjsonRes([`${progressLine}\n${finalLine(503, { error: 'save_failed', retryable: true })}\n`]), { onProgress: () => {} });
  assert.deepEqual(r, { kind: 'error', retryable: true, error: 'save_failed' });
});

test('client stream that ends or breaks before a final line is a retryable network_error', async () => {
  const expected = { kind: 'error', retryable: true, error: 'network_error' };
  assert.deepEqual(await run(async () => ndjsonRes([`${progressLine}\n`]), { onProgress: () => {} }), expected);
  assert.deepEqual(await run(async () => ndjsonRes([`${progressLine}\n`], { breakAfter: true }), { onProgress: () => {} }), expected);
});

test('client falls back to JSON when response is not NDJSON', async () => {
  const events = [];
  const r = await run(async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ type: 'clarify', reason: 'unknown' }) }), { onProgress: e => events.push(e) });
  assert.deepEqual(events, []);
  assert.deepEqual([r.kind, r.reason], ['clarify', 'unknown']);
  const e400 = await run(async () => ({ ok: false, status: 400, headers: { get: () => 'application/json' }, json: async () => ({ error: 'invalid_request' }) }), { onProgress: () => {} });
  assert.deepEqual(e400, { kind: 'error', retryable: false, error: 'invalid_request' });
});
