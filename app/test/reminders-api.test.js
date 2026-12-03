import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { handleReminders } from '../api/_lib/reminders.js';
import { createHandler } from '../api/reminders.js';

const AUTH = 'Bearer good';
const NOW = new Date('2026-11-09T10:00:00+08:00');
const ts = iso => ({ toMillis: () => Date.parse(iso) });

function makeDeps(overrides = {}) {
  const calls = { getReminder: [], updateReminder: [], deleteReminder: [] };
  const reminders = {
    future: { id: 'future', user_id: 'uid-1', content: '喝水', scheduled_at: ts('2026-11-09T12:00:00+08:00'), status: 'pending' },
    past: { id: 'past', user_id: 'uid-1', content: '開會', scheduled_at: ts('2026-11-09T08:00:00+08:00'), status: 'sent', sent_at: ts('2026-11-09T08:00:30+08:00') },
    theirs: { id: 'theirs', user_id: 'uid-2', content: '別人的', scheduled_at: ts('2026-11-09T12:00:00+08:00') },
  };
  const deps = {
    verifyIdToken: async token => {
      if (token === 'other') return { uid: 'uid-1', email: 'x@example.com', email_verified: false, firebase: { sign_in_provider: 'google.com' } };
      if (token !== 'good') throw Object.assign(new Error('bad'), { code: 'auth/argument-error' });
      return { uid: 'uid-1', email: 'alice@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
    },
    isAllowedEmail: async () => true,
    getReminder: async id => { calls.getReminder.push(id); return reminders[id] ? { ...reminders[id] } : null; },
    updateReminder: async (id, fields) => { calls.updateReminder.push({ id, fields }); },
    deleteReminder: async id => { calls.deleteReminder.push(id); },
    now: () => NOW,
    ...overrides,
  };
  return { deps, calls };
}

const call = (deps, method, body, authHeader = AUTH) => handleReminders({ method, authHeader, body }, deps);

beforeEach(t => { t.mock.method(console, 'error', () => {}); });

test('snooze a not-yet-due reminder adds 60 minutes to scheduled_at', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'future', action: 'snooze' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { reminder: { id: 'future', task: '喝水', scheduledAt: '2026-11-09T05:00:00.000Z', status: 'pending' } });
  assert.deepEqual(calls.updateReminder, [{ id: 'future', fields: { scheduledAt: new Date('2026-11-09T05:00:00.000Z') } }]);
});

test('snooze an overdue reminder adds 60 minutes to now and resets sent state', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'PATCH', { id: 'past', action: 'snooze' });
  assert.equal(res.status, 200);
  assert.equal(res.body.reminder.scheduledAt, '2026-11-09T03:00:00.000Z');
  assert.equal(res.body.reminder.status, 'pending');
  assert.equal(calls.updateReminder[0].fields.scheduledAt.toISOString(), '2026-11-09T03:00:00.000Z');
});

test('DELETE own reminder calls deleteReminder', async () => {
  const { deps, calls } = makeDeps();
  const res = await call(deps, 'DELETE', { id: 'past' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { deleted: 'past' });
  assert.deepEqual(calls.deleteReminder, ['past']);
});

test('reminder owned by someone else or missing: 404 and no write', async () => {
  const { deps, calls } = makeDeps();
  for (const [method, body] of [['PATCH', { id: 'theirs', action: 'snooze' }], ['DELETE', { id: 'theirs' }]]) {
    const res = await call(deps, method, body);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not_found' });
  }
  const missing = await call(deps, 'DELETE', { id: 'nope' });
  assert.equal(missing.status, 404);
  assert.equal(calls.updateReminder.length, 0);
  assert.equal(calls.deleteReminder.length, 0);
});

test('input validation', async () => {
  const { deps, calls } = makeDeps();
  const bad = [
    ['PATCH', { id: 'future' }],
    ['PATCH', { id: 'future', action: 'complete' }],
    ['PATCH', { action: 'snooze' }],
    ['PATCH', { id: 5, action: 'snooze' }],
    ['PATCH', { id: 'a/b', action: 'snooze' }],
    ['PATCH', { id: 'x'.repeat(201), action: 'snooze' }],
    ['DELETE', { id: '' }],
    ['DELETE', null],
    ['DELETE', [1]],
    ['DELETE', undefined],
  ];
  for (const [method, body] of bad) {
    const res = await call(deps, method, body);
    assert.equal(res.status, 400, JSON.stringify([method, body]));
    assert.deepEqual(res.body, { error: 'invalid_request' });
  }
  assert.equal((await call(deps, 'GET', { id: 'future' })).status, 405);
  assert.equal(calls.getReminder.length, 0);
});

test('auth failures never touch the database', async () => {
  const { deps, calls } = makeDeps();
  assert.equal((await call(deps, 'DELETE', { id: 'past' }, '')).status, 401);
  assert.equal((await call(deps, 'DELETE', { id: 'past' }, 'Bearer bad')).status, 401);
  assert.equal((await call(deps, 'DELETE', { id: 'past' }, 'Bearer other')).status, 403);
  assert.equal(calls.getReminder.length, 0);
});

test('read failure is 503 read_failed, write failures are 503 save_failed', async () => {
  const read = makeDeps({ getReminder: async () => { throw new Error('offline'); } });
  const r1 = await call(read.deps, 'DELETE', { id: 'past' });
  assert.equal(r1.status, 503);
  assert.deepEqual(r1.body, { error: 'read_failed', retryable: true });

  const upd = makeDeps({ updateReminder: async () => { throw new Error('offline'); } });
  const r2 = await call(upd.deps, 'PATCH', { id: 'future', action: 'snooze' });
  assert.equal(r2.status, 503);
  assert.deepEqual(r2.body, { error: 'save_failed', retryable: true });

  const del = makeDeps({ deleteReminder: async () => { throw new Error('offline'); } });
  const r3 = await call(del.deps, 'DELETE', { id: 'past' });
  assert.equal(r3.status, 503);
  assert.deepEqual(r3.body, { error: 'save_failed', retryable: true });
});

test('http handler: 405 for other methods, parses string body', async () => {
  const { deps, calls } = makeDeps();
  const handler = createHandler(deps);
  const run = async (method, body) => {
    const out = { headers: {} };
    const res = {
      setHeader: (k, v) => { out.headers[k] = v; },
      end: text => { out.body = JSON.parse(text); },
    };
    await handler({ method, headers: { authorization: AUTH }, body }, res);
    out.status = res.statusCode;
    return out;
  };
  const get = await run('GET');
  assert.equal(get.status, 405);
  assert.equal(get.headers.Allow, 'PATCH, DELETE');
  const del = await run('DELETE', JSON.stringify({ id: 'past' }));
  assert.equal(del.status, 200);
  assert.deepEqual(calls.deleteReminder, ['past']);
  const garbage = await run('DELETE', '{not json');
  assert.equal(garbage.status, 400);
});
