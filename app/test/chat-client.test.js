import test from 'node:test';
import assert from 'node:assert/strict';
import { sendChat, messageForStorage, attachmentPreview } from '../src/chatApi.js';

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const run = (fetchImpl, extra = {}) => sendChat({ text: 'hi', getToken: async () => 'tok', fetchImpl, ...extra });

test('200 note_saved', async () => {
  const r = await run(reply(200, { type: 'note_saved', note: { id: 'n1' } }));
  assert.equal(r.kind, 'note_saved');
  assert.equal(r.note.id, 'n1');
});

test('200 reminder_set', async () => {
  const r = await run(reply(200, { type: 'reminder_set', reminder: { id: 'r1', task: 't', scheduledAt: 'x' } }));
  assert.equal(r.kind, 'reminder_set');
  assert.equal(r.reminder.task, 't');
});

test('200 reminder_unparsable', async () => {
  assert.equal((await run(reply(200, { type: 'reminder_unparsable' }))).kind, 'reminder_unparsable');
});

test('200 reminder_recurring_unsupported', async () => {
  const r = await run(reply(200, { type: 'reminder_recurring_unsupported', quota: { used: 1, remaining: 49 } }));
  assert.deepEqual(r, { kind: 'reminder_recurring_unsupported', quota: { used: 1, remaining: 49 } });
});

test('200 calendar_draft and calendar_unparsable', async () => {
  const draft = { title: '校慶', allDay: true, start: '2026-11-21', end: '2026-11-22' };
  const r = await run(reply(200, { type: 'calendar_draft', draft, quota: { used: 1, remaining: 49 } }));
  assert.deepEqual(r, { kind: 'calendar_draft', draft, quota: { used: 1, remaining: 49 } });
  const unparsable = await run(reply(200, { type: 'calendar_unparsable', quota: { used: 2, remaining: 48 } }));
  assert.deepEqual(unparsable, { kind: 'calendar_unparsable', quota: { used: 2, remaining: 48 } });
});

test('200 answer', async () => {
  const r = await run(reply(200, { type: 'answer', found: true, reply: 'a\nb' }));
  assert.deepEqual([r.kind, r.found, r.reply], ['answer', true, 'a\nb']);
});

test('200 clarify', async () => {
  const r = await run(reply(200, { type: 'clarify', reason: 'unknown' }));
  assert.deepEqual([r.kind, r.reason], ['clarify', 'unknown']);
});

test('429 quota_exceeded', async () => {
  const r = await run(reply(429, { error: 'quota_exceeded', resetAt: 'T' }));
  assert.deepEqual([r.kind, r.resetAt], ['quota_exceeded', 'T']);
});

test('503 retryable error', async () => {
  const r = await run(reply(503, { error: 'save_failed', retryable: true }));
  assert.deepEqual(r, { kind: 'error', retryable: true, error: 'save_failed' });
});

test('network error is retryable', async () => {
  const r = await run(async () => { throw new TypeError('fail'); });
  assert.equal(r.kind, 'error');
  assert.equal(r.retryable, true);
});

test('401 and 403 map to auth', async () => {
  assert.equal((await run(reply(401, { error: 'unauthorized' }))).kind, 'auth');
  assert.equal((await run(reply(403, {}))).kind, 'auth');
});

test('400 is non-retryable error', async () => {
  const r = await run(reply(400, { error: 'invalid_request' }));
  assert.deepEqual(r, { kind: 'error', retryable: false, error: 'invalid_request' });
});

test('sends Authorization, body, mode and last 6 history turns', async () => {
  let seen;
  const history = Array.from({ length: 9 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  await run(async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ type: 'answer', reply: '' }) }; }, { mode: 'QUERY_BRAIN', history });
  assert.equal(seen.url, '/api/chat');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.Authorization, 'Bearer tok');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.text, 'hi');
  assert.equal(body.mode, 'QUERY_BRAIN');
  assert.equal(body.history.length, 6);
  assert.equal(body.history[0].content, 'm3');
});

test('omits mode and history when absent', async () => {
  let body;
  await run(async (u, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ type: 'answer' }) }; });
  assert.deepEqual(body, { text: 'hi' });
});

test('sends attachment in body and allows empty text', async () => {
  let body;
  const attachment = { kind: 'image', mimeType: 'image/jpeg', data: 'AAA', thumb: 'BBB', width: 10, height: 20 };
  await sendChat({ text: '', attachment, getToken: async () => 'tok', fetchImpl: async (u, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ type: 'note_saved', note: {} }) }; } });
  assert.deepEqual(body, { text: '', attachment });
});

test('400 invalid_attachment is non-retryable', async () => {
  const r = await run(reply(400, { error: 'invalid_attachment' }));
  assert.deepEqual(r, { kind: 'error', retryable: false, error: 'invalid_attachment' });
});

test('messageForStorage drops attachment data but keeps thumb and name', () => {
  const full = { kind: 'image', data: 'BIG', thumb: 'T' };
  const msg = { id: 2, role: 'assistant', result: { kind: 'error' }, req: { text: 'x', attachment: full } };
  const stored = messageForStorage(msg);
  assert.deepEqual(stored.req.attachment, { kind: 'image', thumb: 'T', stripped: true });
  assert.equal(JSON.stringify(stored).includes('BIG'), false);
  assert.equal(msg.req.attachment.data, 'BIG');
  const pdf = messageForStorage({ req: { attachment: { kind: 'pdf', data: 'BIG', name: 'a.pdf' } } });
  assert.deepEqual(pdf.req.attachment, { kind: 'pdf', name: 'a.pdf', stripped: true });
  const plain = { id: 1, role: 'user', text: 'hi' };
  assert.equal(messageForStorage(plain), plain);
  assert.equal(attachmentPreview(null), null);
});
