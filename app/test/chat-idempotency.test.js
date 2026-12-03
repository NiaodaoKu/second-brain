import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleChat } from '../api/_lib/chat.js';
import { sendChat, newRequestId } from '../src/chatApi.js';

const NOW = new Date('2026-11-06T04:00:00Z');
const AUTH = 'Bearer good';
const RID = 'req-12345678';
const reply = obj => ({ text: JSON.stringify(obj) });
const organized = { category: '工作', title: '週會重點', organized_content: '- 週五交報告' };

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

function makeDeps() {
  const queue = [];
  const calls = { gemini: 0, saveNote: [], saveReminder: [], findExisting: [], newId: 0 };
  const saved = new Map();
  const deps = {
    verifyIdToken: async () => ({ uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }),
    isAllowedEmail: async () => true,
    db: fakeDb(),
    gemini: async () => { calls.gemini++; const next = queue.shift(); if (!next) throw new Error('unexpected gemini call'); return next; },
    getDailyLimit: async () => 50,
    getUserCategories: async () => ['工作', '其他'],
    getUserTags: async () => ['工作'],
    getUserNotes: async () => [],
    findExisting: async (uid, requestId) => { calls.findExisting.push([uid, requestId]); return saved.get(`${uid}_${requestId}`) || null; },
    saveNote: async note => {
      calls.saveNote.push(note);
      saved.set(note.id, { kind: 'note', note: { id: note.id, summary: note.summary, category: note.category, content: note.content, hasImage: Boolean(note.image), thumb: note.image?.thumb } });
      return note.id;
    },
    saveReminder: async r => {
      calls.saveReminder.push(r);
      saved.set(r.reminderId, { kind: 'reminder', reminder: { id: r.reminderId, task: r.content, scheduledAt: r.scheduledAt } });
    },
    newId: () => { calls.newId++; return 'rem-auto'; },
    now: () => NOW,
    nowTaipeiIso: () => '2026-11-06T12:00:00+08:00',
  };
  return { deps, queue, calls };
}

const chat = (deps, body) => handleChat({ authHeader: AUTH, body }, deps);
const usage = deps => deps.db.store.get('usage/uid-1_2026-11-06');

beforeEach(t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

test('requestId note: deterministic id, retry returns duplicate without save, Gemini or quota', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const first = await chat(deps, { text: '週五要交報告', mode: 'SAVE_NOTE', requestId: RID });
  assert.equal(first.status, 200);
  assert.equal(first.body.type, 'note_saved');
  assert.equal(first.body.duplicate, undefined);
  assert.equal(calls.saveNote[0].id, `uid-1_${RID}`);
  assert.equal(first.body.note.id, `uid-1_${RID}`);
  const geminiBefore = calls.gemini;

  const retry = await chat(deps, { text: '週五要交報告', mode: 'SAVE_NOTE', requestId: RID });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.type, 'note_saved');
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.note.id, `uid-1_${RID}`);
  assert.equal(retry.body.note.summary, '週會重點');
  assert.equal(retry.body.quota, undefined);
  assert.equal(calls.saveNote.length, 1);
  assert.equal(calls.gemini, geminiBefore);
  assert.equal(usage(deps).count, 1);
});

test('requestId reminder: retry returns duplicate reminder_set without save, Gemini or quota', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' }));
  const first = await chat(deps, { text: '明天十點提醒我開會', mode: 'REMINDER', requestId: RID });
  assert.equal(first.body.type, 'reminder_set');
  assert.equal(calls.saveReminder[0].reminderId, `uid-1_${RID}`);
  assert.equal(calls.newId, 0);
  const geminiBefore = calls.gemini;

  const retry = await chat(deps, { text: '明天十點提醒我開會', mode: 'REMINDER', requestId: RID });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.type, 'reminder_set');
  assert.equal(retry.body.duplicate, true);
  assert.deepEqual(retry.body.reminder, { id: `uid-1_${RID}`, task: '開會', scheduledAt: '2026-11-07T10:00:00+08:00' });
  assert.equal(retry.body.quota, undefined);
  assert.equal(calls.saveReminder.length, 1);
  assert.equal(calls.gemini, geminiBefore);
  assert.equal(usage(deps).count, 1);
});

test('requestId query: saved final body is replayed without another Gemini call or quota use', async () => {
  const { deps, queue, calls } = makeDeps();
  const results = new Map();
  deps.claimChatResult = async (uid, requestId) => {
    const id = `${uid}_${requestId}`;
    const saved = results.get(id);
    if (saved) return { claimed: false, body: saved };
    results.set(id, null);
    return { claimed: true };
  };
  deps.saveChatResult = async (uid, requestId, body) => results.set(`${uid}_${requestId}`, body);
  deps.releaseChatResult = async (uid, requestId) => results.delete(`${uid}_${requestId}`);
  queue.push(reply({ found: true, reply: '衣索比亞淺焙', referencedNoteIds: [] }));
  const first = await chat(deps, { text: '我喜歡的咖啡', mode: 'QUERY_BRAIN', requestId: RID });
  assert.equal(first.status, 200);
  assert.equal(first.body.type, 'answer');
  const used = usage(deps).count;
  const geminiCalls = calls.gemini;
  const replay = await chat(deps, { text: '我喜歡的咖啡', mode: 'QUERY_BRAIN', requestId: RID });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, first.body);
  assert.equal(calls.gemini, geminiCalls);
  assert.equal(usage(deps).count, used);
});

test('simultaneous requestId call returns retryable conflict without a second quota or Gemini call', async () => {
  const { deps } = makeDeps();
  const results = new Map();
  let releaseGemini;
  let started;
  const enteredGemini = new Promise(resolve => { started = resolve; });
  const geminiGate = new Promise(resolve => { releaseGemini = resolve; });
  let geminiCalls = 0;
  deps.gemini = async () => {
    geminiCalls++;
    started();
    await geminiGate;
    return reply(organized);
  };
  deps.getChatResult = async (uid, requestId) => {
    const id = `${uid}_${requestId}`;
    return results.has(id) ? results.get(id) ? { body: results.get(id) } : { processing: true } : null;
  };
  deps.claimChatResult = async (uid, requestId) => {
    const id = `${uid}_${requestId}`;
    if (results.has(id)) return { claimed: false, body: results.get(id) };
    results.set(id, null);
    return { claimed: true };
  };
  deps.saveChatResult = async (uid, requestId, body) => results.set(`${uid}_${requestId}`, body);
  deps.releaseChatResult = async (uid, requestId) => results.delete(`${uid}_${requestId}`);
  const request = { text: '週五要交報告', mode: 'SAVE_NOTE', requestId: RID };
  const firstPromise = chat(deps, request);
  await enteredGemini;
  const second = await chat(deps, request);
  assert.equal(second.status, 409);
  assert.equal(usage(deps).count, 1);
  assert.equal(geminiCalls, 1);
  releaseGemini();
  assert.equal((await firstPromise).status, 200);
  assert.equal((await chat(deps, request)).status, 200);
  assert.equal(usage(deps).count, 1);
  assert.equal(geminiCalls, 1);
});

test('push failure does not replace a saved final chat result', async () => {
  const { deps, queue } = makeDeps();
  const saved = [];
  deps.saveChatResult = async (_uid, _requestId, body) => saved.push(body);
  deps.sendChatPush = async () => { throw new Error('push unavailable'); };
  queue.push(reply(organized));
  const result = await chat(deps, { text: '週五要交報告', mode: 'SAVE_NOTE', requestId: RID });
  assert.equal(result.status, 200);
  assert.equal(result.body.type, 'note_saved');
  assert.deepEqual(saved, [result.body]);
});

test('invalid requestId returns 400 before any lookup', async () => {
  const { deps, calls } = makeDeps();
  for (const requestId of ['short', 'has space 12345', 'a'.repeat(65), 12345678, '../../etc/passwd']) {
    const res = await chat(deps, { text: 'hi', mode: 'SAVE_NOTE', requestId });
    assert.deepEqual(res, { status: 400, body: { error: 'invalid_request' } });
  }
  assert.equal(calls.findExisting.length, 0);
  assert.equal(calls.gemini, 0);
});

test('no requestId keeps old behaviour: auto ids, no lookup', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized), reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' }));
  await chat(deps, { text: 'a', mode: 'SAVE_NOTE' });
  await chat(deps, { text: 'b', mode: 'REMINDER' });
  assert.equal('id' in calls.saveNote[0], false);
  assert.equal(calls.saveReminder[0].reminderId, 'rem-auto');
  assert.equal(calls.findExisting.length, 0);
});

test('findExisting failure returns retryable 503 without consuming quota', async () => {
  const { deps, calls } = makeDeps();
  deps.findExisting = async () => { throw new Error('down'); };
  const res = await chat(deps, { text: 'a', mode: 'SAVE_NOTE', requestId: RID });
  assert.deepEqual(res, { status: 503, body: { error: 'read_failed', retryable: true } });
  assert.equal(calls.gemini, 0);
  assert.equal(usage(deps), undefined);
});

test('client sends requestId in POST body; newRequestId yields valid ids', async () => {
  let sent;
  await sendChat({
    text: 'hi', requestId: RID, getToken: async () => 't',
    fetchImpl: async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ type: 'clarify', reason: 'unknown' }) }; },
  });
  assert.equal(sent.requestId, RID);
  assert.match(newRequestId(), /^[A-Za-z0-9-]{8,64}$/);
});
