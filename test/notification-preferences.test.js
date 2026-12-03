const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../db.js'), 'utf8');
const start = source.indexOf('async function getNotificationPreferences(');
const end = source.indexOf('async function getPushSubscriptions', start);
assert.ok(start >= 0 && end > start);
let value;
const context = vm.createContext({ console: { error() {} }, db: { collection: name => {
  assert.equal(name, 'users');
  return { doc: uid => {
    assert.equal(uid, 'u1');
    return { get: async () => ({ exists: value !== undefined, data: () => value }) };
  } };
} } });
vm.runInContext(source.slice(start, end), context);
(async () => {
  for (const data of [undefined, {}, { notify: {} }]) {
    value = data;
    assert.deepEqual({ ...await context.getNotificationPreferences('u1') }, { reminders: true, briefing: true, chat: true, solarTerms: false });
  }
  for (const solarTerms of [false, 'true', 1, null]) {
    value = { notify: { solarTerms } };
    assert.equal((await context.getNotificationPreferences('u1')).solarTerms, false);
  }
  value = { notify: { solarTerms: true } };
  assert.deepEqual({ ...await context.getNotificationPreferences('u1') }, { reminders: true, briefing: true, chat: true, solarTerms: true });
  value = { notify: { reminders: false } };
  assert.deepEqual({ ...await context.getNotificationPreferences('u1') }, { reminders: false, briefing: true, chat: true, solarTerms: false });
  value = { notify: { briefing: false } };
  assert.deepEqual({ ...await context.getNotificationPreferences('u1') }, { reminders: true, briefing: false, chat: true, solarTerms: false });
  value = { notify: { chat: false } };
  assert.deepEqual({ ...await context.getNotificationPreferences('u1') }, { reminders: true, briefing: true, chat: false, solarTerms: false });
  console.log('notification preferences tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
