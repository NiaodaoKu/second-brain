import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleNotes } from '../api/_lib/notes.js';
import { createHandler } from '../api/notes.js';

const AUTH = 'Bearer good';

function makeDeps(overrides = {}) {
  const calls = { getNote: [], updateNote: [], deleteNoteWithImages: [] };
  const notes = {
    mine: { id: 'mine', user_id: 'uid-1', summary: '舊重點', content: '舊內容', category: '工作', source: 'app' },
    tagged: { id: 'tagged', user_id: 'uid-1', summary: 's', content: 'c', category: '工作', tags: ['工作', '報告'] },
    theirs: { id: 'theirs', user_id: 'uid-2', summary: '別人的', content: 'x', category: '其他' },
  };
  const deps = {
    verifyIdToken: async token => {
      if (token === 'other') return { uid: 'uid-1', email: 'x@example.com', email_verified: false, firebase: { sign_in_provider: 'google.com' } };
      if (token !== 'good') throw Object.assign(new Error('bad'), { code: 'auth/argument-error' });
      return { uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    getNote: async id => { calls.getNote.push(id); return notes[id] ? { ...notes[id] } : null; },
    updateNote: async (id, fields) => { calls.updateNote.push({ id, fields }); },
    deleteNoteWithImages: async id => { calls.deleteNoteWithImages.push(id); },
    ...overrides,
  };
  return { deps, calls };
}

const call = (deps, method, body, authHeader = AUTH) => handleNotes({ method, authHeader, body }, deps);

beforeEach(t => { t.mock.method(console, 'error', () => {}); });

test('P3-A2 PATCH own note: writes only allowed fields, ignores user_id', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'mine', summary: ' 新重點 ', user_id: 'x', source: 'hack', created_at: 1 });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { note: { id: 'mine', summary: '新重點', content: '舊內容', category: '工作', tags: ['工作'] } });
  assert.deepEqual(calls.updateNote, [{ id: 'mine', fields: { summary: '新重點' } }]);
});

test('PATCH can update all three fields', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'mine', summary: 's', content: 'c', category: '生活' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.note, { id: 'mine', summary: 's', content: 'c', category: '生活', tags: ['生活'] });
  assert.deepEqual(calls.updateNote[0].fields, { summary: 's', content: 'c', category: '生活' });
});

test('PATCH someone else note: 404 and no write', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'theirs', summary: 'hack' });
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'not_found' });
  assert.equal(calls.updateNote.length, 0);
});

test('DELETE own note calls deleteNoteWithImages', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'DELETE', { id: 'mine' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { deleted: 'mine' });
  assert.deepEqual(calls.deleteNoteWithImages, ['mine']);
});

test('DELETE someone else note: 404, no delete', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'DELETE', { id: 'theirs' });
  assert.equal(res.status, 404);
  assert.equal(calls.deleteNoteWithImages.length, 0);
});

test('missing note: 404 for PATCH and DELETE', async () => {
  const { deps, calls } = makeDeps();
  assert.equal((await call(deps, 'PATCH', { id: 'nope', summary: 's' })).status, 404);
  assert.equal((await call(deps, 'DELETE', { id: 'nope' })).status, 404);
  assert.equal(calls.updateNote.length + calls.deleteNoteWithImages.length, 0);
});

test('auth: 401 missing/invalid token, 403 unverified, 403 not allowlisted; nothing touched', async () => {
  const { deps, calls } = makeDeps();
  assert.equal((await call(deps, 'DELETE', { id: 'mine' }, '')).status, 401);
  assert.equal((await call(deps, 'DELETE', { id: 'mine' }, 'Bearer bad')).status, 401);
  assert.equal((await call(deps, 'DELETE', { id: 'mine' }, 'Bearer other')).status, 403);
  const denied = makeDeps({ isAllowedEmail: async () => false });
  assert.equal((await call(denied.deps, 'PATCH', { id: 'mine', summary: 's' })).status, 403);
  assert.equal(calls.getNote.length + denied.calls.getNote.length, 0);
});

test('400 invalid requests', async () => {
  const { deps, calls } = makeDeps();
  const bad = [
    ['PATCH', undefined],
    ['PATCH', 'text'],
    ['PATCH', []],
    ['PATCH', { summary: 's' }],
    ['PATCH', { id: '', summary: 's' }],
    ['PATCH', { id: 5, summary: 's' }],
    ['PATCH', { id: 'a/b', summary: 's' }],
    ['PATCH', { id: 'x'.repeat(201), summary: 's' }],
    ['PATCH', { id: 'mine' }],
    ['PATCH', { id: 'mine', user_id: 'uid-1' }],
    ['PATCH', { id: 'mine', summary: '   ' }],
    ['PATCH', { id: 'mine', summary: 'x'.repeat(101) }],
    ['PATCH', { id: 'mine', content: 'x'.repeat(20001) }],
    ['PATCH', { id: 'mine', category: 'x'.repeat(17) }],
    ['PATCH', { id: 'mine', summary: 123 }],
    ['PATCH', { id: 'mine', summary: null }],
    ['DELETE', {}],
    ['DELETE', { id: 'a/b' }],
  ];
  for (const [method, body] of bad) {
    const res = await call(deps, method, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(res.body, { error: 'invalid_request' });
  }
  assert.equal(calls.getNote.length, 0);
});

test('boundary lengths are accepted', async () => {
  const { deps } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'mine', summary: 'x'.repeat(100), content: 'y'.repeat(20000), category: 'z'.repeat(16) });
  assert.equal(res.status, 200);
});

test('unsupported method in handleNotes: 405', async () => {
  const { deps } = makeDeps();
  assert.equal((await call(deps, 'GET', { id: 'mine' })).status, 405);
});

test('firestore failures: read -> 503 read_failed, write -> 503 save_failed', async () => {
  const readFail = makeDeps({ getNote: async () => { throw new Error('boom'); } });
  const r1 = await call(readFail.deps, 'DELETE', { id: 'mine' });
  assert.deepEqual([r1.status, r1.body], [503, { error: 'read_failed', retryable: true }]);

  const updFail = makeDeps({ updateNote: async () => { throw new Error('boom'); } });
  const r2 = await call(updFail.deps, 'PATCH', { id: 'mine', summary: 's' });
  assert.deepEqual([r2.status, r2.body], [503, { error: 'save_failed', retryable: true }]);

  const delFail = makeDeps({ deleteNoteWithImages: async () => { throw new Error('boom'); } });
  const r3 = await call(delFail.deps, 'DELETE', { id: 'mine' });
  assert.deepEqual([r3.status, r3.body], [503, { error: 'save_failed', retryable: true }]);
});

function fakeRes() {
  const res = { headers: {}, statusCode: 0, body: '' };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.end = b => { res.body = b; };
  return res;
}

test('HTTP handler: parses string body, 405 with Allow, bad JSON -> 400', async () => {
  const { deps, calls } = makeDeps();
  const handler = createHandler(deps);

  const ok = fakeRes();
  await handler({ method: 'PATCH', headers: { authorization: AUTH }, body: JSON.stringify({ id: 'mine', summary: 's' }) }, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(JSON.parse(ok.body).note.summary, 's');
  assert.equal(calls.updateNote.length, 1);

  const del = fakeRes();
  await handler({ method: 'DELETE', headers: { authorization: AUTH }, body: { id: 'mine' } }, del);
  assert.equal(del.statusCode, 200);

  const bad = fakeRes();
  await handler({ method: 'PATCH', headers: { authorization: AUTH }, body: '{oops' }, bad);
  assert.equal(bad.statusCode, 400);

  for (const method of ['GET', 'POST', 'PUT']) {
    const r = fakeRes();
    await handler({ method, headers: {}, body: undefined }, r);
    assert.equal(r.statusCode, 405);
    assert.equal(r.headers.Allow, 'PATCH, DELETE');
  }
});

test('PATCH tags: dedupes, trims and sets category to the first tag', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'mine', tags: [' 生活 ', '旅行', '生活'], category: '別的' });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.updateNote[0].fields, { tags: ['生活', '旅行'], category: '生活' });
  assert.deepEqual(res.body.note.tags, ['生活', '旅行']);
  assert.equal(res.body.note.category, '生活');
});

test('PATCH category only on a tagged note replaces the first tag', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'tagged', category: '學習' });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.updateNote[0].fields, { category: '學習', tags: ['學習', '報告'] });
});

test('PATCH rejects invalid tags without writing', async () => {
  for (const tags of [[], ['a', 'b', 'c', 'd'], 'x', [1], ['  '], ['a/b'], ['x'.repeat(17)], null]) {
    const { deps, calls } = makeDeps();
    const res = await call(deps, 'PATCH', { id: 'mine', tags });
    assert.equal(res.status, 400, JSON.stringify(tags));
    assert.equal(calls.updateNote.length, 0);
  }
});
