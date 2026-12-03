import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handlePush } from '../api/_lib/push.js';
import { createHandler } from '../api/push.js';
import { savePushSubscription } from '../api/_lib/admin.js';

const AUTH = 'Bearer good';
const subscription = { endpoint: 'https://api.push.apple.com/3/device/abc', keys: { p256dh: 'Abc_123-', auth: 'Def_456-' } };

function makeDeps(overrides = {}) {
  const saved = [];
  return {
    saved,
    deps: {
      verifyIdToken: async token => {
        if (token === 'unverified') return { uid: 'u1', email: 'a@example.com', email_verified: false, firebase: { sign_in_provider: 'google.com' } };
        if (token !== 'good') throw Object.assign(new Error('bad token'), { code: 'auth/argument-error' });
        return { uid: 'u1', email: 'a@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
      },
      isAllowedEmail: async () => true,
      publicKey: () => 'public-key',
      saveSubscription: async (uid, sub) => { saved.push({ uid, sub }); },
      ...overrides,
    },
  };
}
const call = (deps, method, body, authHeader = AUTH) => handlePush({ method, body, authHeader }, deps);
beforeEach(t => { t.mock.method(console, 'error', () => {}); });

test('GET requires an eligible login and returns public key or 503', async () => {
  const { deps, saved } = makeDeps();
  assert.equal((await call(deps, 'GET', null, '')).status, 401);
  assert.equal((await call(deps, 'GET', null, 'Bearer bad')).status, 401);
  assert.equal((await call(deps, 'GET', null, 'Bearer unverified')).status, 403);
  assert.deepEqual(await call(deps, 'GET'), { status: 200, body: { publicKey: 'public-key' } });
  assert.deepEqual(await call(makeDeps({ publicKey: () => '' }).deps, 'GET'), {
    status: 503, body: { error: 'push_unconfigured', retryable: true },
  });
  assert.equal(saved.length, 0);
});

test('POST validates endpoint allowlist and base64url keys before saving', async () => {
  const { deps, saved } = makeDeps();
  const bad = [
    null, [], {}, { subscription: null },
    { subscription: { ...subscription, endpoint: 'http://fcm.googleapis.com/x' } },
    { subscription: { ...subscription, endpoint: 'https://127.0.0.1/x' } },
    { subscription: { ...subscription, endpoint: 'https://push.apple.com.evil.com/x' } },
    { subscription: { ...subscription, endpoint: 'https://example.com/x' } },
    { subscription: { ...subscription, keys: { ...subscription.keys, p256dh: '' } } },
    { subscription: { ...subscription, keys: { ...subscription.keys, auth: 'bad+key' } } },
    { subscription: { ...subscription, keys: { ...subscription.keys, auth: 'a'.repeat(201) } } },
  ];
  for (const body of bad) assert.deepEqual(await call(deps, 'POST', body), { status: 400, body: { error: 'invalid_request' } });
  assert.equal(saved.length, 0);
  assert.deepEqual(await call(deps, 'POST', { subscription: { ...subscription, extra: 'ignored' } }), { status: 200, body: { ok: true } });
  assert.deepEqual(saved, [{ uid: 'u1', sub: subscription }]);
});

test('POST auth failure and save failure do not expose internal errors', async () => {
  const { deps, saved } = makeDeps();
  assert.equal((await call(deps, 'POST', { subscription }, '')).status, 401);
  assert.equal(saved.length, 0);
  const failed = makeDeps({ saveSubscription: async () => { throw new Error('internal Firestore detail'); } });
  assert.deepEqual(await call(failed.deps, 'POST', { subscription }), {
    status: 503, body: { error: 'save_failed', retryable: true },
  });
});

test('HTTP handler parses body, sets no-store, and rejects other methods', async () => {
  const { deps, saved } = makeDeps();
  const handler = createHandler(deps);
  const run = async (method, body) => {
    const out = { headers: {} };
    const res = { setHeader: (key, value) => { out.headers[key] = value; }, end: text => { out.body = JSON.parse(text); } };
    await handler({ method, body, headers: { authorization: AUTH } }, res);
    return { ...out, status: res.statusCode };
  };
  const disallowed = await run('DELETE');
  assert.equal(disallowed.status, 405);
  assert.equal(disallowed.headers.Allow, 'GET, POST');
  assert.equal((await run('POST', '{bad')).status, 400);
  const ok = await run('POST', JSON.stringify({ subscription }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.equal(ok.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(saved.length, 1);
});

test('subscription transaction deduplicates and keeps the newest ten', async () => {
  const state = { push_subscriptions: Array.from({ length: 10 }, (_, index) => ({
    endpoint: `https://fcm.googleapis.com/send/${index}`,
    keys: subscription.keys,
    created_at: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  })) };
  const ref = { path: 'users/u1' };
  const db = {
    collection: name => { assert.equal(name, 'users'); return { doc: uid => { assert.equal(uid, 'u1'); return ref; } }; },
    runTransaction: async callback => callback({
      get: async target => { assert.equal(target, ref); return { data: () => state }; },
      set: (target, value, options) => {
        assert.equal(target, ref);
        assert.deepEqual(options, { merge: true });
        Object.assign(state, value);
      },
    }),
  };
  const now = () => new Date('2026-02-01T00:00:00.000Z');
  await savePushSubscription(db, 'u1', { ...subscription, endpoint: state.push_subscriptions[0].endpoint }, now);
  assert.equal(state.push_subscriptions.length, 10);
  assert.equal(state.push_subscriptions.filter(item => item.endpoint.endsWith('/0')).length, 1);
  assert.equal(state.push_subscriptions.at(-1).created_at, now().toISOString());
  await savePushSubscription(db, 'u1', subscription, now);
  assert.equal(state.push_subscriptions.length, 10);
  assert.equal(state.push_subscriptions.some(item => item.endpoint.endsWith('/1')), false);
  assert.equal(state.push_subscriptions.at(-1).endpoint, subscription.endpoint);
  await assert.rejects(savePushSubscription(db, 'u1', { ...subscription, endpoint: 'https://127.0.0.1' }, now));
});
