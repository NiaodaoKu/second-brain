import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleSettings } from '../api/_lib/settings.js';
import { createHandler } from '../api/settings.js';
import { saveNotificationSettings } from '../api/_lib/admin.js';

function fixture(overrides = {}) {
  const writes = [];
  return { writes, deps: {
    verifyIdToken: async token => {
      if (token !== 'good') throw Object.assign(new Error('expired'), { code: 'auth/id-token-expired' });
      return { uid: 'verified-user', email: 'member@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    saveNotify: async (uid, notify) => writes.push({ uid, notify }),
    isOwner: async () => false,
    ...overrides,
  } };
}
const call = (deps, body, authHeader = 'Bearer good', method = 'POST') => handleSettings({ method, body, authHeader }, deps);
beforeEach(t => t.mock.method(console, 'error', () => {}));

test('settings require verified eligible login before any write or owner lookup', async () => {
  const { deps, writes } = fixture();
  assert.equal((await call(deps, { notify: { briefing: false } }, '')).status, 401);
  assert.equal((await call(deps, { notify: { briefing: false } }, 'Bearer expired')).status, 401);
  assert.equal((await call(fixture({ isAllowedEmail: async () => false }).deps, { notify: { reminders: true } })).status, 403);
  assert.equal(writes.length, 0);
  assert.equal((await call(deps, null, '', 'GET')).status, 401);
});

test('only nonempty boolean notification patches are accepted, rejecting unknown top-level and nested keys', async () => {
  const { deps, writes } = fixture();
  for (const body of [null, [], {}, { notify: null }, { notify: [] }, { notify: {} },
    { notify: { reminders: 0 } }, { notify: { briefing: 'false' } }, { notify: { reminders: null } }, { notify: { chat: 'false' } },
    { notify: { reminders: false, other: true } }, { notify: { reminders: true }, userId: 'victim' },
    { notify: { reminders: true }, extra: {} }, { notify: { solarTerms: 'true' } }, { notify: { solarTerms: 1 } }, { notify: { solarterms: true } },
    JSON.parse('{"notify":{"__proto__":true}}')]) {
    assert.deepEqual(await call(deps, body), { status: 400, body: { error: 'invalid_request' } });
  }
  assert.equal(writes.length, 0);
  for (const notify of [{ reminders: false }, { briefing: true }, { chat: false }, { reminders: true, briefing: false, chat: true }, { solarTerms: true }, { solarTerms: false }]) {
    assert.deepEqual(await call(deps, { notify }), { status: 200, body: { ok: true } });
    assert.deepEqual(writes.at(-1), { uid: 'verified-user', notify });
  }
});

test('storage adapter merges exactly supplied nested fields into the verified users document', async () => {
  const calls = [];
  const db = { collection: name => {
    assert.equal(name, 'users');
    return { doc: uid => {
      assert.equal(uid, 'verified-user');
      return { set: async (value, options) => calls.push({ value, options }) };
    } };
  } };
  await saveNotificationSettings(db, 'verified-user', { briefing: false });
  assert.deepEqual(calls, [{ value: { notify: { briefing: false } }, options: { merge: true } }]);
});

test('write failure is retryable 503 without leaking internal details', async () => {
  const { deps } = fixture({ saveNotify: async () => { throw new Error('private details'); } });
  assert.deepEqual(await call(deps, { notify: { reminders: false } }), { status: 503, body: { error: 'save_failed', retryable: true } });
});

test('GET returns only an owner boolean derived from the authenticated lowercased email', async () => {
  const { deps } = fixture({ isOwner: async email => { assert.equal(email, 'member@example.com'); return true; } });
  assert.deepEqual(await call(deps, { userId: 'ignored' }, 'Bearer good', 'GET'), { status: 200, body: { isOwner: true } });
  assert.deepEqual(await call(fixture().deps, null, 'Bearer good', 'GET'), { status: 200, body: { isOwner: false } });
  const failed = fixture({ isOwner: async () => { throw new Error('private'); } });
  assert.deepEqual(await call(failed.deps, null, 'Bearer good', 'GET'), { status: 503, body: { error: 'settings_unavailable', retryable: true } });
});

test('HTTP settings handler parses JSON, sends no-store, and rejects unsupported methods', async () => {
  const { deps } = fixture();
  const handler = createHandler(deps);
  const run = async (method, body) => {
    const out = { headers: {} };
    const res = { setHeader: (key, value) => { out.headers[key] = value; }, end: text => { out.body = JSON.parse(text); } };
    await handler({ method, body, headers: { authorization: 'Bearer good' } }, res);
    return { ...out, status: res.statusCode };
  };
  const badMethod = await run('DELETE');
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.Allow, 'GET, POST');
  assert.equal((await run('POST', '{broken')).status, 400);
  const result = await run('POST', '{"notify":{"reminders":false}}');
  assert.equal(result.status, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.headers['Content-Type'], 'application/json; charset=utf-8');
});
