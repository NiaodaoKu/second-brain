import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationPreferences, heartbeatIsStale } from '../src/settings/settingsUtils.js';
import { updateNotify, getSettingsInfo } from '../src/settings/settingsApi.js';

test('notification settings default on and only explicit false disables each type', () => {
  for (const value of [undefined, null, {}, { reminders: true }, { reminders: 'false' }]) assert.deepEqual(notificationPreferences(value), { reminders: true, briefing: true, chat: true, solarTerms: false });
  assert.deepEqual(notificationPreferences({ reminders: false }), { reminders: false, briefing: true, chat: true, solarTerms: false });
  assert.deepEqual(notificationPreferences({ briefing: false }), { reminders: true, briefing: false, chat: true, solarTerms: false });
  assert.deepEqual(notificationPreferences({ chat: false }), { reminders: true, briefing: true, chat: false, solarTerms: false });
});

test('solar terms notification defaults off and only explicit true enables it', () => {
  for (const value of [undefined, null, {}, { solarTerms: false }, { solarTerms: 'true' }, { solarTerms: 1 }]) assert.equal(notificationPreferences(value).solarTerms, false);
  assert.deepEqual(notificationPreferences({ solarTerms: true }), { reminders: true, briefing: true, chat: true, solarTerms: true });
});

test('heartbeat uses last_seen and pauses only after five minutes, missing heartbeat is stale', () => {
  const now = Date.parse('2026-11-09T10:00:00Z');
  assert.equal(heartbeatIsStale({ toMillis: () => now - 300000 }, now), false);
  assert.equal(heartbeatIsStale({ toMillis: () => now - 300001 }, now), true);
  assert.equal(heartbeatIsStale(new Date(now - 1000), now), false);
  assert.equal(heartbeatIsStale('2026-11-09T09:54:59Z', now), true);
  for (const value of [null, undefined, {}, 'bad']) assert.equal(heartbeatIsStale(value, now), true);
});

test('client sends only the changed preference using a bearer token', async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(url, '/api/settings');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(options.body), { notify: { reminders: false } });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  assert.equal((await updateNotify({ getToken: async () => 'token', notify: { reminders: false }, fetchImpl })).kind, 'ok');
});

test('client distinguishes auth and retry failures and GET owner info has no body', async t => {
  t.mock.method(console, 'error', () => {});
  for (const status of [401, 403, 503]) {
    const result = await updateNotify({ getToken: async () => 'token', notify: { briefing: false }, fetchImpl: async () => ({ ok: false, status }) });
    assert.equal(result.kind, status === 503 ? 'error' : 'auth');
  }
  assert.equal((await updateNotify({ getToken: async () => { throw new Error('offline'); }, notify: { briefing: true } })).kind, 'error');
  const info = await getSettingsInfo({ getToken: async () => 'token', fetchImpl: async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    return { ok: true, json: async () => ({ isOwner: false }) };
  } });
  assert.deepEqual(info, { kind: 'ok', data: { isOwner: false } });
});
