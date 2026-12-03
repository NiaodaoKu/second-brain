import test from 'node:test';
import assert from 'node:assert/strict';
import { completeReminder, snoozeReminder } from '../src/todo/remindersApi.js';

const getToken = async () => 'tok';
const respond = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('completeReminder sends DELETE with id', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = { url, init }; return respond(200, { deleted: 'r1' })(); };
  assert.deepEqual(await completeReminder({ id: 'r1', getToken, fetchImpl }), { kind: 'ok', deleted: 'r1' });
  assert.equal(call.url, '/api/reminders');
  assert.equal(call.init.method, 'DELETE');
  assert.equal(call.init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(call.init.body), { id: 'r1' });
});

test('snoozeReminder sends PATCH with snooze action', async () => {
  let call;
  const reminder = { id: 'r1', task: '喝水', scheduledAt: '2026-11-09T03:00:00.000Z', status: 'pending' };
  const fetchImpl = async (url, init) => { call = init; return respond(200, { reminder })(); };
  assert.deepEqual(await snoozeReminder({ id: 'r1', getToken, fetchImpl }), { kind: 'ok', reminder });
  assert.equal(call.method, 'PATCH');
  assert.deepEqual(JSON.parse(call.body), { id: 'r1', action: 'snooze' });
});

test('status mapping', async () => {
  const run = (status, body) => snoozeReminder({ id: 'r1', getToken, fetchImpl: respond(status, body) });
  assert.deepEqual(await run(404, { error: 'not_found' }), { kind: 'not_found' });
  assert.deepEqual(await run(401, {}), { kind: 'auth' });
  assert.deepEqual(await run(403, {}), { kind: 'auth' });
  assert.deepEqual(await run(400, { error: 'invalid_request' }), { kind: 'error', retryable: false, error: 'invalid_request' });
  assert.deepEqual(await run(503, { error: 'save_failed' }), { kind: 'error', retryable: true, error: 'save_failed' });
  assert.deepEqual(await run(500, null), { kind: 'error', retryable: true, error: 'server_error' });
});

test('network and token failures are retryable errors', async () => {
  const boom = async () => { throw new Error('offline'); };
  assert.deepEqual(await completeReminder({ id: 'r1', getToken, fetchImpl: boom }), { kind: 'error', retryable: true, error: 'network_error' });
  assert.deepEqual(await snoozeReminder({ id: 'r1', getToken: boom }), { kind: 'error', retryable: true, error: 'network_error' });
});
