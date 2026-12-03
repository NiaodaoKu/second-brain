import test from 'node:test';
import assert from 'node:assert/strict';
import { updateNote, deleteNote } from '../src/brain/notesApi.js';

const getToken = async () => 'tok';
const respond = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('updateNote sends PATCH with bearer token and only given fields', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = { url, init }; return respond(200, { note: { id: 'a', summary: 's' } })(); };
  const r = await updateNote({ id: 'a', summary: 's', getToken, fetchImpl });
  assert.deepEqual(r, { kind: 'ok', note: { id: 'a', summary: 's' } });
  assert.equal(call.url, '/api/notes');
  assert.equal(call.init.method, 'PATCH');
  assert.equal(call.init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(call.init.body), { id: 'a', summary: 's' });
});

test('deleteNote sends DELETE with id', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = init; return respond(200, { deleted: 'a' })(); };
  assert.deepEqual(await deleteNote({ id: 'a', getToken, fetchImpl }), { kind: 'ok', deleted: 'a' });
  assert.equal(call.method, 'DELETE');
  assert.deepEqual(JSON.parse(call.body), { id: 'a' });
});

test('status mapping', async () => {
  const run = (status, body) => updateNote({ id: 'a', summary: 's', getToken, fetchImpl: respond(status, body) });
  assert.deepEqual(await run(404, { error: 'not_found' }), { kind: 'not_found' });
  assert.deepEqual(await run(401, {}), { kind: 'auth' });
  assert.deepEqual(await run(403, {}), { kind: 'auth' });
  assert.deepEqual(await run(400, { error: 'invalid_request' }), { kind: 'error', retryable: false, error: 'invalid_request' });
  assert.deepEqual(await run(503, { error: 'save_failed' }), { kind: 'error', retryable: true, error: 'save_failed' });
  assert.deepEqual(await run(500, null), { kind: 'error', retryable: true, error: 'server_error' });
});

test('network and token failures are retryable errors', async () => {
  const boom = async () => { throw new Error('offline'); };
  assert.deepEqual(await deleteNote({ id: 'a', getToken, fetchImpl: boom }),
    { kind: 'error', retryable: true, error: 'network_error' });
  assert.deepEqual(await deleteNote({ id: 'a', getToken: boom, fetchImpl: respond(200, {}) }),
    { kind: 'error', retryable: true, error: 'network_error' });
});
