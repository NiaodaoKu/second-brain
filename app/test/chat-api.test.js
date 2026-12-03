import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleChat } from '../api/_lib/chat.js';
import { createHandler } from '../api/chat.js';

const NOW = new Date('2026-11-06T04:00:00Z');
const AUTH = 'Bearer good';
const OPTIONS = ['SAVE_NOTE', 'REMINDER', 'QUERY_BRAIN'];
const reply = obj => ({ text: JSON.stringify(obj) });
const intent = action => reply({ action, confidence: 0.9, needs_expansion: false });
const organized = { category: '工作', tags: ['工作', '報告', '雜項', '多的'], title: '週會重點', organized_content: '- 週五交報告' };

function fakeDb() {
  const store = new Map();
  return {
    store,
    collection: name => ({
      doc: id => ({ path: `${name}/${id}` }),
    }),
    runTransaction: async fn => fn({
      get: async ref => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
      set: (ref, data) => { store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); },
    }),
  };
}

function makeDeps(overrides = {}) {
  const queue = [];
  const calls = { gemini: [], saveNote: [], saveReminder: [], getUserNotes: [], getUserCategories: [] };
  const deps = {
    verifyIdToken: async token => {
      if (token !== 'good') throw Object.assign(new Error('bad'), { code: 'auth/argument-error' });
      return { uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    db: fakeDb(),
    gemini: async params => {
      calls.gemini.push(params);
      const next = queue.shift();
      if (!next) throw new Error('unexpected gemini call');
      if (next instanceof Error) throw next;
      return next;
    },
    getDailyLimit: async () => 50,
    getUserCategories: async uid => { calls.getUserCategories.push(uid); return ['工作', '其他']; },
    getUserTags: async () => ['工作'],
    getUserNotes: async uid => {
      calls.getUserNotes.push(uid);
      return [{ id: 'n1', category: '工作', summary: '咖啡豆', content: '喜歡衣索比亞淺焙', message_url: null }];
    },
    saveNote: async note => { calls.saveNote.push(note); return 'note-1'; },
    saveReminder: async r => { calls.saveReminder.push(r); },
    newId: () => 'rem-1',
    now: () => NOW,
    nowTaipeiIso: () => '2026-11-06T12:00:00+08:00',
    ...overrides,
  };
  return { deps, queue, calls };
}

const chat = (deps, body, authHeader = AUTH) => handleChat({ authHeader, body }, deps);
const usage = deps => deps.db.store.get('usage/uid-1_2026-11-06');

beforeEach(t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

test('P3-A1 記筆記: saves with token uid, ignores body userId, consumes quota', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = await chat(deps, { text: '週五要交報告', userId: 'attacker', user_id: 'attacker' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    type: 'note_saved',
    note: { id: 'note-1', summary: '週會重點', category: '工作', tags: ['工作', '報告', '雜項'], content: '- 週五交報告' },
    quota: { used: 1, remaining: 49 },
  });
  assert.equal(calls.saveNote.length, 1);
  assert.deepEqual(calls.saveNote[0], { userId: 'uid-1', content: '- 週五交報告', category: '工作', tags: ['工作', '報告', '雜項'], summary: '週會重點' });
  assert.match(calls.gemini[1].contents[0], /既有標籤（優先沿用，近義詞用既有名稱）：工作/);
  assert.deepEqual(calls.getUserCategories, ['uid-1']);
  assert.equal(usage(deps).count, 1);
  assert.equal(calls.saveReminder.length, 0);
});

test('P3-A1 設提醒: saves reminder with uid and newId', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('REMINDER'), reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' }));
  const res = await chat(deps, { text: '明天十點提醒我開會', userId: 'attacker' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    type: 'reminder_set',
    reminder: { id: 'rem-1', task: '開會', scheduledAt: '2026-11-07T10:00:00+08:00' },
    quota: { used: 1, remaining: 49 },
  });
  assert.deepEqual(calls.saveReminder, [{ reminderId: 'rem-1', content: '開會', scheduledAt: '2026-11-07T10:00:00+08:00', userId: 'uid-1' }]);
  assert.match(calls.gemini[1].contents, /2026-11-06T12:00:00\+08:00/);
  assert.equal(calls.saveNote.length, 0);
});

test('P3-A1 設提醒: unparsable time returns reminder_unparsable without writing', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('REMINDER'), reply({ nothing: true }));
  const res = await chat(deps, { text: '提醒我' });
  assert.equal(res.status, 200);
  assert.equal(res.body.type, 'reminder_unparsable');
  assert.equal(calls.saveReminder.length, 0);
});

test('P3-A1 設提醒: recurring request returns reminder_recurring_unsupported without writing', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('REMINDER'), reply({ scheduledAt: '2026-11-22T08:00:00+08:00', task: '節氣名稱', recurring: true }));
  const res = await chat(deps, { text: '每個節氣的當天早上提醒我節氣的名稱' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { type: 'reminder_recurring_unsupported', quota: { used: 1, remaining: 49 } });
  assert.equal(calls.saveReminder.length, 0);
});

test('P3-A1 查筆記: reads only caller notes, prompt carries them, no writes', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('QUERY_BRAIN'), reply({ found: true, reply: '衣索比亞淺焙', referencedNoteIds: ['n1', 'ghost'] }));
  const res = await chat(deps, { text: '我喜歡什麼咖啡？', userId: 'attacker' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    type: 'answer', found: true, reply: '衣索比亞淺焙', referencedNoteIds: ['n1'], quota: { used: 1, remaining: 49 },
  });
  assert.deepEqual(calls.getUserNotes, ['uid-1']);
  assert.match(calls.gemini[1].contents, /喜歡衣索比亞淺焙/);
  assert.equal(calls.saveNote.length, 0);
  assert.equal(calls.saveReminder.length, 0);
});

test('P3-A1 聽不懂: UNKNOWN intent clarifies with three options and no writes', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('UNKNOWN'));
  const res = await chat(deps, { text: '哈囉' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { type: 'clarify', reason: 'unknown', options: OPTIONS, quota: { used: 1, remaining: 49 } });
  assert.equal(calls.saveNote.length + calls.saveReminder.length, 0);
});

test('P3-A1 聽不懂: vague reference clarifies without calling Gemini', async () => {
  const { deps, calls } = makeDeps();
  const res = await chat(deps, { text: '那個…上次說的那個' });
  assert.equal(res.status, 200);
  assert.equal(res.body.type, 'clarify');
  assert.equal(res.body.reason, 'unknown');
  assert.equal(calls.gemini.length, 0);
  assert.equal(calls.saveNote.length + calls.saveReminder.length, 0);
});

test('P3-A1 聽不懂: unsupported Bot-only intent also clarifies as unknown', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('QUERY_CALENDAR'));
  const res = await chat(deps, { text: '查行程' });
  assert.equal(res.body.reason, 'unknown');
  assert.equal(calls.saveNote.length + calls.saveReminder.length, 0);
});

test('ADD_CALENDAR returns timed or all-day draft only and never sends any calendar write request', async t => {
  const fetchCalls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { fetchCalls.push(args); throw new Error('unexpected fetch'); });
  const { deps, queue, calls } = makeDeps({
    fetchImpl: async (...args) => { fetchCalls.push(args); throw new Error('unexpected fetchImpl'); },
  });
  queue.push(
    intent('ADD_CALENDAR'),
    reply({ title: ' 專題會議 ', allDay: false, start: '2026-11-21T14:00:00+08:00' }),
    intent('ADD_CALENDAR'),
    reply({ title: '校慶', allDay: true, start: '2026-11-21' }),
  );
  const timed = await chat(deps, { text: '把 11/21 下午兩點的專題會議加到行事曆' });
  assert.equal(timed.status, 200);
  assert.deepEqual(timed.body, {
    type: 'calendar_draft',
    draft: { title: '專題會議', allDay: false, start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T15:00:00+08:00' },
    quota: { used: 1, remaining: 49 },
  });

  const allDay = await chat(deps, { text: '把 11/21 校慶加到行事曆' });
  assert.equal(allDay.status, 200);
  assert.deepEqual(allDay.body, {
    type: 'calendar_draft',
    draft: { title: '校慶', allDay: true, start: '2026-11-21', end: '2026-11-22' },
    quota: { used: 2, remaining: 48 },
  });
  assert.equal(fetchCalls.length, 0);
  assert.equal(calls.saveNote.length, 0);
  assert.equal(calls.saveReminder.length, 0);
});

test('ADD_CALENDAR returns calendar_unparsable on invalid draft and 502 on Gemini error without writing', async t => {
  const fetchCalls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { fetchCalls.push(args); throw new Error('unexpected fetch'); });
  const { deps, queue, calls } = makeDeps();
  queue.push(reply({ title: '校慶', allDay: false, start: 'not-a-date' }));
  const unparsable = await chat(deps, { text: '加到行事曆', mode: 'ADD_CALENDAR' });
  assert.deepEqual(unparsable, { status: 200, body: { type: 'calendar_unparsable', quota: { used: 1, remaining: 49 } } });

  queue.push(new Error('gemini down'));
  const failed = await chat(deps, { text: '把明天開會加到行事曆', mode: 'ADD_CALENDAR' });
  assert.deepEqual(failed, { status: 502, body: { error: 'ai_unavailable', retryable: true } });
  assert.equal(fetchCalls.length, 0);
  assert.equal(calls.saveNote.length + calls.saveReminder.length, 0);
});

test('P3-A1 聽不懂: classification failure clarifies and never writes', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(new Error('boom'));
  const res = await chat(deps, { text: '記一下' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { type: 'clarify', reason: 'classification_failed', options: OPTIONS, quota: { used: 1, remaining: 49 } });
  assert.equal(calls.saveNote.length + calls.saveReminder.length, 0);
});

test('explicit mode skips classification', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const res = await chat(deps, { text: '週五要交報告', mode: 'SAVE_NOTE' });
  assert.equal(res.body.type, 'note_saved');
  assert.equal(calls.gemini.length, 1);
  assert.match(calls.gemini[0].contents[0], /原始訊息：「週五要交報告」/);
  assert.equal(calls.saveNote.length, 1);
});

test('P3-A1 寫入失敗: saveNote failure returns retryable 503', async () => {
  const { deps, queue } = makeDeps({ saveNote: async () => { throw new Error('firestore down'); } });
  queue.push(intent('SAVE_NOTE'), reply(organized));
  const res = await chat(deps, { text: '週五要交報告' });
  assert.deepEqual(res, { status: 503, body: { error: 'save_failed', retryable: true } });
});

test('P3-A1 寫入失敗: saveReminder failure returns retryable 503', async () => {
  const { deps, queue } = makeDeps({ saveReminder: async () => { throw new Error('firestore down'); } });
  queue.push(intent('REMINDER'), reply({ scheduledAt: '2026-11-07T10:00:00+08:00', task: '開會' }));
  const res = await chat(deps, { text: '明天十點提醒我開會' });
  assert.deepEqual(res, { status: 503, body: { error: 'save_failed', retryable: true } });
});

test('P3-A1 超過額度: third request over limit 2 returns 429 and skips Gemini', async () => {
  const { deps, queue, calls } = makeDeps({ getDailyLimit: async () => 2 });
  queue.push(reply(organized), reply(organized));
  assert.equal((await chat(deps, { text: 'a', mode: 'SAVE_NOTE' })).status, 200);
  const second = await chat(deps, { text: 'b', mode: 'SAVE_NOTE' });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.quota, { used: 2, remaining: 0 });
  const geminiBefore = calls.gemini.length;
  const third = await chat(deps, { text: 'c', mode: 'SAVE_NOTE' });
  assert.deepEqual(third, { status: 429, body: { error: 'quota_exceeded', resetAt: '2026-11-06T16:00:00.000Z' } });
  assert.equal(calls.gemini.length, geminiBefore);
  assert.equal(calls.saveNote.length, 2);
  assert.equal(usage(deps).count, 2);
});

test('missing token returns 401 without consuming quota', async () => {
  const { deps, calls } = makeDeps();
  const res = await chat(deps, { text: 'hi' }, null);
  assert.deepEqual(res, { status: 401, body: { error: 'missing_token' } });
  assert.equal(deps.db.store.size, 0);
  assert.equal(calls.gemini.length, 0);
});

test('non-allowlisted email returns 403 without consuming quota', async () => {
  const { deps, calls } = makeDeps({ isAllowedEmail: async () => false });
  const res = await chat(deps, { text: 'hi' });
  assert.deepEqual(res, { status: 403, body: { error: 'not_allowed' } });
  assert.equal(deps.db.store.size, 0);
  assert.equal(calls.gemini.length, 0);
});

test('invalid requests return 400 without consuming quota', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply({ found: false, referencedNoteIds: [] }));
  const bad = [
    undefined, null, {}, { text: '' }, { text: '   ' }, { text: 5 }, { text: 'x'.repeat(2001) },
    { text: 'hi', mode: 'DELETE_NOTE' }, { text: 'hi', history: 'nope' },
    { text: 'hi', history: [{ role: 'system', content: 'x' }] }, { text: 'hi', history: [{ role: 'user' }] },
  ];
  for (const body of bad) {
    assert.deepEqual(await chat(deps, body), { status: 400, body: { error: 'invalid_request' } }, JSON.stringify(body));
  }
  assert.equal((await chat(deps, { text: 'x'.repeat(2000), mode: 'QUERY_BRAIN' })).status, 200);
  assert.equal(deps.db.store.size, 1);
  assert.equal(calls.gemini.length, 1);
});

test('history is trimmed to last 6 items, truncated, and included in intent prompt', async () => {
  const { deps, queue, calls } = makeDeps();
  const history = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `msg-${i}-` + 'z'.repeat(600) }));
  queue.push(intent('UNKNOWN'));
  await chat(deps, { text: '還有其他的嗎', history });
  const prompt = calls.gemini[0].contents;
  assert.ok(!prompt.includes('msg-0-') && !prompt.includes('msg-1-'));
  for (let i = 2; i < 8; i++) assert.ok(prompt.includes(`${i % 2 ? 'Assistant' : 'User'}: msg-${i}-`));
  assert.ok(!prompt.includes('z'.repeat(501)));
  assert.ok(prompt.includes('z'.repeat(400)));
  assert.match(prompt, /只輸入名詞、短語或關鍵字.*QUERY_BRAIN/);
});

test('Gemini failure while organizing returns 502 ai_unavailable and writes nothing', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(intent('SAVE_NOTE'), new Error('gemini down'));
  const res = await chat(deps, { text: '週五要交報告' });
  assert.deepEqual(res, { status: 502, body: { error: 'ai_unavailable', retryable: true } });
  assert.equal(calls.saveNote.length, 0);
});

test('Gemini failure while querying returns 502 ai_unavailable', async () => {
  const { deps, queue } = makeDeps();
  queue.push(new Error('gemini down'));
  const res = await chat(deps, { text: '咖啡', mode: 'QUERY_BRAIN' });
  assert.deepEqual(res, { status: 502, body: { error: 'ai_unavailable', retryable: true } });
});

test('note read failure returns 503 read_failed', async () => {
  const { deps } = makeDeps({ getUserNotes: async () => { throw new Error('boom'); } });
  const res = await chat(deps, { text: '咖啡', mode: 'QUERY_BRAIN' });
  assert.deepEqual(res, { status: 503, body: { error: 'read_failed', retryable: true } });
});

test('quota lookup failure returns 503 quota_unavailable without calling Gemini', async () => {
  const { deps, calls } = makeDeps({ getDailyLimit: async () => { throw new Error('boom'); } });
  const res = await chat(deps, { text: 'hi', mode: 'SAVE_NOTE' });
  assert.deepEqual(res, { status: 503, body: { error: 'quota_unavailable', retryable: true } });
  assert.equal(calls.gemini.length, 0);
});

test('unexpected error returns 500 server_error', async () => {
  const { deps, queue } = makeDeps({ newId: () => { throw new Error('boom'); } });
  queue.push(intent('REMINDER'));
  const res = await chat(deps, { text: '提醒我' });
  assert.deepEqual(res, { status: 500, body: { error: 'server_error' } });
});

function fakeRes() {
  const res = { headers: {}, setHeader: (k, v) => { res.headers[k.toLowerCase()] = v; }, end: v => { res.output = v; } };
  return res;
}

test('HTTP adapter rejects non-POST with 405', async () => {
  const { deps } = makeDeps();
  const res = fakeRes();
  await createHandler(deps)({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'POST');
  assert.deepEqual(JSON.parse(res.output), { error: 'method_not_allowed' });
});

test('HTTP adapter accepts parsed or string JSON body and sets headers', async () => {
  for (const body of [{ text: '週五要交報告', mode: 'SAVE_NOTE' }, JSON.stringify({ text: '週五要交報告', mode: 'SAVE_NOTE' })]) {
    const { deps, queue } = makeDeps();
    queue.push(reply(organized));
    const res = fakeRes();
    await createHandler(deps)({ method: 'POST', headers: { authorization: AUTH }, body }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.output).type, 'note_saved');
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
  }
});

test('HTTP adapter turns malformed JSON string into 400', async () => {
  const { deps } = makeDeps();
  const res = fakeRes();
  await createHandler(deps)({ method: 'POST', headers: { authorization: AUTH }, body: '{bad' }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(JSON.parse(res.output), { error: 'invalid_request' });
});
