import assert from 'node:assert/strict';
import { test } from 'node:test';
import { urlBase64ToUint8Array, pushSupport, enablePush, syncPush } from '../src/push/pushClient.js';

async function withGlobals(values, run) {
  const saved = new Map();
  for (const [key, value] of Object.entries(values)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  try { return await run(); } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

function environment(permission = 'default', existing = null) {
  const calls = { permission: 0, subscribe: [], requests: [] };
  const subscription = { toJSON: () => ({ endpoint: 'https://api.push.apple.com/device/1', keys: { p256dh: 'abc', auth: 'def' } }) };
  const registration = { pushManager: {
    getSubscription: async () => existing,
    subscribe: async options => { calls.subscribe.push(options); return subscription; },
  } };
  const globals = {
    navigator: { serviceWorker: { ready: Promise.resolve(registration) } },
    PushManager: class {},
    Notification: { permission, requestPermission: async () => { calls.permission++; return 'granted'; } },
  };
  const fetchImpl = async (url, options) => {
    calls.requests.push({ url, options });
    return options.method === 'GET'
      ? { ok: true, status: 200, json: async () => ({ publicKey: 'AQID' }) }
      : { ok: true, status: 200 };
  };
  return { calls, globals, fetchImpl, subscription };
}

test('base64url VAPID key decodes to bytes', () => {
  assert.deepEqual([...urlBase64ToUint8Array('AQID-_8')], [1, 2, 3, 251, 255]);
});

test('unsupported browser and denied permission', async () => {
  await withGlobals({ navigator: {}, PushManager: undefined, Notification: undefined }, async () => {
    assert.equal(pushSupport(), 'unsupported');
  });
  const env = environment('default');
  env.globals.Notification.requestPermission = async () => { env.calls.permission++; return 'denied'; };
  await withGlobals(env.globals, async () => {
    assert.equal(pushSupport(), 'default');
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl: env.fetchImpl }), { kind: 'denied' });
  });
  assert.equal(env.calls.permission, 1);
  assert.equal(env.calls.requests.length, 0);
});

test('enablePush asks permission, gets key, subscribes, and saves with token', async () => {
  const env = environment();
  await withGlobals(env.globals, async () => {
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl: env.fetchImpl }), { kind: 'ok' });
  });
  assert.equal(env.calls.permission, 1);
  assert.deepEqual([...env.calls.subscribe[0].applicationServerKey], [1, 2, 3]);
  assert.equal(env.calls.subscribe[0].userVisibleOnly, true);
  assert.deepEqual(env.calls.requests.map(r => r.options.method), ['GET', 'POST']);
  assert.equal(env.calls.requests[0].options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(env.calls.requests[1].options.body), { subscription: env.subscription.toJSON() });
});

test('enablePush maps expired login to auth without subscribing', async () => {
  const env = environment();
  const fetchImpl = async () => ({ ok: false, status: 401 });
  await withGlobals(env.globals, async () => {
    assert.deepEqual(await enablePush({ getToken: async () => 'expired', fetchImpl }), { kind: 'auth' });
  });
  assert.equal(env.calls.subscribe.length, 0);
});

test('syncPush reuses a granted subscription without asking permission', async () => {
  const existing = { toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'abc', auth: 'def' } }) };
  const env = environment('granted', existing);
  await withGlobals(env.globals, async () => {
    assert.equal(pushSupport(), 'granted');
    assert.deepEqual(await syncPush({ getToken: async () => 'token', fetchImpl: env.fetchImpl }), { kind: 'ok' });
  });
  assert.equal(env.calls.permission, 0);
  assert.equal(env.calls.subscribe.length, 0);
  assert.deepEqual(JSON.parse(env.calls.requests[1].options.body), { subscription: existing.toJSON() });
});

test('GET failure preserves API error and stops before subscribing', async () => {
  const env = environment();
  await withGlobals(env.globals, async () => {
    const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({ error: 'push_unconfigured' }) });
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl }), { kind: 'error', error: 'push_unconfigured' });
  });
  assert.equal(env.calls.subscribe.length, 0);
});

test('subscribe rejection is distinct from a network failure and skips POST', async () => {
  const env = environment();
  const registration = await env.globals.navigator.serviceWorker.ready;
  registration.pushManager.subscribe = async () => { throw new Error('subscription rejected'); };
  await withGlobals(env.globals, async () => {
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl: env.fetchImpl }), { kind: 'error', error: 'subscribe_failed' });
  });
  assert.deepEqual(env.calls.requests.map(r => r.options.method), ['GET']);
});

test('POST failure preserves API error or defaults to save_failed', async () => {
  const env = environment();
  await withGlobals(env.globals, async () => {
    for (const body of [{ error: 'save_failed' }, { error: 'custom_save_error' }, {}]) {
      const fetchImpl = async (url, options) => options.method === 'GET'
        ? env.fetchImpl(url, options)
        : { ok: false, status: 503, json: async () => body };
      assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl }), { kind: 'error', error: body.error || 'save_failed' });
    }
  });
});

test('invalid GET error JSON falls back and fetch rejection remains network_error', async () => {
  const env = environment();
  await withGlobals(env.globals, async () => {
    for (const body of [{}, { error: 123 }, null]) {
      const fetchImpl = async () => ({ ok: false, status: 503, json: async () => body });
      assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl }), { kind: 'error', error: 'public_key_failed' });
    }
    const invalidJson = async () => ({ ok: false, status: 503, json: async () => { throw new Error('invalid JSON'); } });
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl: invalidJson }), { kind: 'error', error: 'public_key_failed' });
    const offline = async () => { throw new Error('offline'); };
    assert.deepEqual(await enablePush({ getToken: async () => 'token', fetchImpl: offline }), { kind: 'error', error: 'network_error' });
  });
});
