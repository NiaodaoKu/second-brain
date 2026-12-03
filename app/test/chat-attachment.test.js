import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleChat } from '../api/_lib/chat.js';

const NOW = new Date('2026-11-06T04:00:00Z');
const AUTH = 'Bearer good';
const reply = obj => ({ text: JSON.stringify(obj) });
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
  const calls = { gemini: [], saveNote: [], fetchUrlMetadata: [] };
  const deps = {
    verifyIdToken: async () => ({ uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }),
    isAllowedEmail: async () => true,
    db: fakeDb(),
    gemini: async params => {
      calls.gemini.push(params);
      const next = queue.shift();
      if (!next) throw new Error('unexpected gemini call');
      return next;
    },
    getDailyLimit: async () => 50,
    getUserCategories: async () => ['工作', '其他'],
    getUserTags: async () => ['工作'],
    getUserNotes: async () => [],
    saveNote: async note => { calls.saveNote.push(note); return 'note-1'; },
    fetchUrlMetadata: async url => { calls.fetchUrlMetadata.push(url); return { title: '範例網頁標題', desc: '範例描述' }; },
    saveReminder: async () => {},
    newId: () => 'rem-1',
    now: () => NOW,
    nowTaipeiIso: () => '2026-11-06T12:00:00+08:00',
    ...overrides,
  };
  return { deps, queue, calls };
}

const image = (extra = {}) => ({ kind: 'image', mimeType: 'image/jpeg', data: b64(1000), thumb: b64(500), width: 1200, height: 800, ...extra });
const pdf = (extra = {}) => ({ kind: 'pdf', mimeType: 'application/pdf', data: b64(2000), name: '講義.pdf', ...extra });
const chat = (deps, body) => handleChat({ authHeader: AUTH, body }, deps);
const usage = deps => deps.db.store.get('usage/uid-1_2026-11-06');

beforeEach(t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

test('P4-A1 image attachment: skips classification, sends inlineData, saves image', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const att = image();
  const res = await chat(deps, { text: '', attachment: att });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    type: 'note_saved',
    note: { id: 'note-1', summary: '週會重點', category: '工作', tags: ['工作'], content: '- 週五交報告', hasImage: true, thumb: att.thumb },
    quota: { used: 1, remaining: 49 },
  });
  assert.equal(calls.gemini.length, 1);
  assert.deepEqual(calls.gemini[0].contents[1], { inlineData: { data: att.data, mimeType: 'image/jpeg' } });
  assert.equal(calls.saveNote.length, 1);
  assert.deepEqual(calls.saveNote[0], {
    userId: 'uid-1', content: '- 週五交報告', category: '工作', tags: ['工作'], summary: '週會重點',
    image: { data: att.data, mimeType: 'image/jpeg', thumb: att.thumb, width: 1200, height: 800 },
  });
  assert.equal(usage(deps).count, 1);
});

test('P4-A1 image attachment ignores a conflicting mode and keeps the caption', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const res = await chat(deps, { text: '這是會議白板', mode: 'QUERY_BRAIN', attachment: image() });
  assert.equal(res.body.type, 'note_saved');
  assert.match(calls.gemini[0].contents[0], /這是會議白板/);
});

test('P4-A1 pdf attachment: inlineData pdf, attachmentName saved, no image', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const att = pdf();
  const res = await chat(deps, { text: '期中範圍', attachment: att });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.note, { id: 'note-1', summary: '週會重點', category: '工作', tags: ['工作'], content: '- 週五交報告' });
  assert.deepEqual(calls.gemini[0].contents[1], { inlineData: { data: att.data, mimeType: 'application/pdf' } });
  assert.match(calls.gemini[0].contents[0], /附件檔名：講義\.pdf/);
  assert.deepEqual(calls.saveNote[0], {
    userId: 'uid-1', content: '- 週五交報告', category: '工作', tags: ['工作'], summary: '週會重點', attachmentName: '講義.pdf',
  });
  assert.equal('image' in calls.saveNote[0], false);
});

test('P4-A1 invalid attachments: 400, no quota, no Gemini', async () => {
  const bad = [
    image({ data: b64(350_001) }),
    image({ thumb: b64(20_001) }),
    image({ mimeType: 'image/png' }),
    image({ width: 0 }),
    image({ height: 4097 }),
    image({ width: 10.5 }),
    image({ data: 'not base64!!' }),
    image({ data: '' }),
    image({ thumb: undefined }),
    pdf({ data: b64(3_000_001) }),
    pdf({ mimeType: 'application/zip' }),
    pdf({ name: 'x'.repeat(121) }),
    pdf({ name: '' }),
    { kind: 'video', mimeType: 'video/mp4', data: b64(10) },
    'string',
    [],
  ];
  for (const attachment of bad) {
    const { deps, calls } = makeDeps();
    const res = await chat(deps, { text: 'hi', attachment });
    assert.deepEqual(res, { status: 400, body: { error: 'invalid_attachment' } }, JSON.stringify(attachment).slice(0, 80));
    assert.equal(calls.gemini.length, 0);
    assert.equal(calls.saveNote.length, 0);
    assert.equal(usage(deps), undefined);
  }
});

test('P4-A1 attachment size boundaries are accepted', async () => {
  for (const attachment of [image({ data: b64(350_000), thumb: b64(20_000), width: 4096, height: 4096 }), pdf({ data: b64(3_000_000), name: 'x'.repeat(120) })]) {
    const { deps, queue } = makeDeps();
    queue.push(reply(organized));
    assert.equal((await chat(deps, { text: '', attachment })).status, 200);
  }
});

test('P4-A1 text rules with attachment: empty text ok, over 2000 or missing rejected', async () => {
  const { deps } = makeDeps();
  assert.deepEqual((await chat(deps, { text: 'x'.repeat(2001), attachment: image() })).body, { error: 'invalid_request' });
  assert.deepEqual((await chat(deps, { attachment: image() })).body, { error: 'invalid_request' });
  assert.deepEqual((await chat(deps, { text: '  ' })).body, { error: 'invalid_request' });
  assert.equal(usage(deps), undefined);
});

test('P4-A1 attachment: Gemini failure is 502 and save failure is 503', async () => {
  const a = makeDeps();
  a.deps.gemini = async () => { throw new Error('down'); };
  assert.deepEqual((await chat(a.deps, { text: '', attachment: image() })).body, { error: 'ai_unavailable', retryable: true });
  const b = makeDeps({ saveNote: async () => { throw new Error('fs'); } });
  b.queue.push(reply(organized));
  assert.deepEqual((await chat(b.deps, { text: '', attachment: image() })).body, { error: 'save_failed', retryable: true });
});

test('P4-A1 link note: metadata fetched and title appears in the prompt', async () => {
  const { deps, queue, calls } = makeDeps();
  queue.push(reply(organized));
  const res = await chat(deps, { text: '看這個 https://example.com/a?b=1 和 https://other.example/', mode: 'SAVE_NOTE' });
  assert.equal(res.body.type, 'note_saved');
  assert.deepEqual(calls.fetchUrlMetadata, ['https://example.com/a?b=1']);
  assert.match(calls.gemini[0].contents[0], /網址標題: 範例網頁標題/);
  assert.match(calls.gemini[0].contents[0], /網址描述: 範例描述/);
  assert.match(calls.saveNote[0].content, /參考連結/);
  assert.match(calls.saveNote[0].content, /https:\/\/example\.com\/a\?b=1/);
});

test('P4-A1 link note: metadata failure or null still saves the note', async () => {
  for (const fetchUrlMetadata of [async () => { throw new Error('boom'); }, async () => null]) {
    const { deps, queue, calls } = makeDeps({ fetchUrlMetadata });
    queue.push(reply(organized));
    const res = await chat(deps, { text: '記一下 https://example.com/', mode: 'SAVE_NOTE' });
    assert.equal(res.status, 200);
    assert.equal(res.body.type, 'note_saved');
    assert.doesNotMatch(calls.gemini[0].contents[0], /網址標題/);
    assert.equal(calls.saveNote.length, 1);
  }
});

test('P4-A1 no metadata fetch for http links, attachments, or non-save modes', async () => {
  const a = makeDeps();
  a.queue.push(reply(organized));
  await chat(a.deps, { text: 'http://example.com/', mode: 'SAVE_NOTE' });
  assert.equal(a.calls.fetchUrlMetadata.length, 0);

  const b = makeDeps();
  b.queue.push(reply(organized));
  await chat(b.deps, { text: 'https://example.com/', attachment: image() });
  assert.equal(b.calls.fetchUrlMetadata.length, 0);

  const c = makeDeps();
  c.queue.push(reply({ found: false, reply: '沒有', referenced_note_ids: [] }));
  await chat(c.deps, { text: 'https://example.com/', mode: 'QUERY_BRAIN' });
  assert.equal(c.calls.fetchUrlMetadata.length, 0);
});
