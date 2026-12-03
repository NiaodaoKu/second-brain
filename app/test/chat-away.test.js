import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChatPayload, handleChatAway, shouldSendChatPush } from '../api/_lib/chat-away.js';

function fixture() {
  const writes = [];
  const deps = {
    verifyIdToken: async token => {
      if (token !== 'good') throw Object.assign(new Error('expired'), { code: 'auth/id-token-expired' });
      return { uid: 'verified-user', email: 'member@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    markChatAway: async (uid, requestId, away) => writes.push({ uid, requestId, away }),
  };
  return { deps, writes };
}

test('chat-away requires a verified user and validates requestId before writing', async () => {
  const { deps, writes } = fixture();
  assert.equal((await handleChatAway({ authHeader: '', body: { requestId: '12345678' } }, deps)).status, 401);
  assert.equal((await handleChatAway({ authHeader: 'Bearer expired', body: { requestId: '12345678' } }, deps)).status, 401);
  for (const body of [null, [], {}, { requestId: '../victim' }, { requestId: 'short' },
    { requestId: 12345678 }, { requestId: '12345678', back: 'true' },
    { requestId: '12345678', uid: 'victim' }]) {
    assert.equal((await handleChatAway({ authHeader: 'Bearer good', body }, deps)).status, 400);
  }
  assert.equal(writes.length, 0);
});

test('chat-away derives uid from token and records hidden and visible states', async () => {
  const { deps, writes } = fixture();
  const call = body => handleChatAway({ authHeader: 'Bearer good', body }, deps);
  assert.deepEqual(await call({ requestId: 'req-12345678' }), { status: 200, body: { ok: true } });
  assert.deepEqual(await call({ requestId: 'req-12345678', back: true }), { status: 200, body: { ok: true } });
  assert.deepEqual(writes, [
    { uid: 'verified-user', requestId: 'req-12345678', away: true },
    { uid: 'verified-user', requestId: 'req-12345678', away: false },
  ]);
});

test('chat completion payload is plain text, at most 80 characters, and links to core', () => {
  const reply = `**粗體** [連結](https://example.com) ${'甲'.repeat(90)}`;
  const payload = buildChatPayload({ reply }, 'req-12345678');
  assert.deepEqual(payload, {
    title: 'Second Brain', body: `粗體 連結 ${'甲'.repeat(74)}`,
    url: '/#core', tag: 'chat-req-12345678',
  });
  assert.equal(Array.from(payload.body).length, 80);
});

test('chat completion push needs away state, enabled chat preference and VAPID keys', () => {
  const base = { away: true, notify: {}, publicKey: 'public', privateKey: 'private' };
  assert.equal(shouldSendChatPush(base), true);
  for (const change of [{ away: false }, { notify: { chat: false } }, { privateKey: '' }, { publicKey: '' }]) {
    assert.equal(shouldSendChatPush({ ...base, ...change }), false);
  }
});
