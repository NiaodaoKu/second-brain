import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkSession } from '../api/_lib/session.js';

const googleToken = (email, extra = {}) => ({ uid: 'user-1', email, email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...extra });

test('missing or malformed Authorization does not verify a token', async () => {
  let verified = 0;
  const deps = {
    verifyIdToken: async () => { verified++; },
    isAllowedEmail: async () => { throw new Error('allowlist must not be queried'); },
  };
  for (const header of [undefined, '', 'token', 'Basic abc', 'Bearer', 'Bearer abc extra']) {
    assert.deepEqual(await checkSession(header, deps), { status: 401, body: { error: 'missing_token' } });
  }
  assert.equal(verified, 0);
});

test('invalid or expired token returns 401 without querying allowlist', async () => {
  for (const code of ['auth/argument-error', 'auth/id-token-expired']) {
    let queried = 0;
    const result = await checkSession('Bearer token', {
      verifyIdToken: async () => { throw Object.assign(new Error(code), { code }); },
      isAllowedEmail: async () => { queried++; },
    });
    assert.deepEqual(result, { status: 401, body: { error: 'invalid_token' } });
    assert.equal(queried, 0);
  }
});

test('server credential failure during verification returns 500, not invalid_token', async () => {
  const result = await checkSession('Bearer token', {
    verifyIdToken: async () => { throw Object.assign(new Error('Failed to parse private key'), { code: 'app/invalid-credential' }); },
    isAllowedEmail: async () => { throw new Error('allowlist must not be queried'); },
  });
  assert.deepEqual(result, { status: 500, body: { error: 'server_error' } });
});

test('non-Google or unverified email cannot query allowlist', async () => {
  for (const decoded of [
    googleToken('alice@example.com', { firebase: { sign_in_provider: 'password' } }),
    googleToken('alice@example.com', { email_verified: false }),
    googleToken('alice@example.com', { email_verified: undefined }),
  ]) {
    let queried = 0;
    const result = await checkSession('Bearer token', {
      verifyIdToken: async () => decoded,
      isAllowedEmail: async () => { queried++; return true; },
    });
    assert.deepEqual(result, { status: 403, body: { error: 'not_allowed' } });
    assert.equal(queried, 0);
  }
});
test('valid token with nonallowlisted email returns 403', async () => {
  const emails = [];
  const result = await checkSession('Bearer token', {
    verifyIdToken: async () => googleToken('other@example.com'),
    isAllowedEmail: async email => { emails.push(email); return false; },
  });
  assert.deepEqual(result, { status: 403, body: { error: 'not_allowed' } });
  assert.deepEqual(emails, ['other@example.com']);
});

test('token without email returns 403 without querying allowlist', async () => {
  let queried = 0;
  const result = await checkSession('Bearer token', {
    verifyIdToken: async () => googleToken(undefined),
    isAllowedEmail: async () => { queried++; },
  });
  assert.deepEqual(result, { status: 403, body: { error: 'not_allowed' } });
  assert.equal(queried, 0);
});

test('allowlisted email is normalized and returns token uid and email', async () => {
  const tokens = [];
  const emails = [];
  const result = await checkSession('Bearer abc', {
    verifyIdToken: async token => { tokens.push(token); return googleToken('ALICE@EXAMPLE.COM'); },
    isAllowedEmail: async email => { emails.push(email); return email === 'alice@example.com'; },
  });
  assert.deepEqual(result, { status: 200, body: { uid: 'user-1', email: 'alice@example.com' } });
  assert.deepEqual(tokens, ['abc']);
  assert.deepEqual(emails, ['alice@example.com']);
});

test('allowlist failure returns 503 without exposing internal error', async t => {
  t.mock.method(console, 'error', () => {});
  const result = await checkSession('Bearer abc', {
    verifyIdToken: async () => googleToken('alice@example.com'),
    isAllowedEmail: async () => { throw new Error('Firestore internal detail'); },
  });
  assert.deepEqual(result, { status: 503, body: { error: 'allowlist_unavailable' } });
});

test('session handler writes JSON status and no-store headers', async () => {
  const source = readFileSync(new URL('../api/session.js', import.meta.url), 'utf8');
  const sessionImport = "import { checkSession } from './_lib/session.js';";
  const adminImport = "import { sessionDeps } from './_lib/admin.js';";
  assert.ok(source.includes(sessionImport));
  assert.ok(source.includes(adminImport));
  const isolated = source
    .replace(sessionImport, "import { checkSession } from '" + new URL('../api/_lib/session.js', import.meta.url).href + "';")
    .replace(adminImport, "const sessionDeps = { verifyIdToken: async () => ({ uid: 'user-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }), isAllowedEmail: async () => true };");
  const { default: handler } = await import('data:text/javascript;base64,' + Buffer.from(isolated).toString('base64'));
  const headers = {};
  let output;
  const res = {
    setHeader: (name, value) => { headers[name.toLowerCase()] = value; },
    end: value => { output = value; },
  };
  await handler({ headers: { authorization: 'Bearer abc' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(output), { uid: 'user-1', email: 'alice@example.com' });
  assert.equal(headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(headers['cache-control'], 'no-store');
  await handler({ headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(JSON.parse(output), { error: 'missing_token' });
});
