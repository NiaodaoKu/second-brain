import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/screens/SettingsScreen.jsx', import.meta.url), 'utf8');
const start = source.indexOf('  async function toggleNotify(');
const end = source.indexOf('  function chooseTheme', start);
assert.ok(start >= 0 && end > start);
function fixture(updateNotify) {
  let context;
  context = vm.createContext({
    notify: { reminders: true, briefing: true }, pending: false, error: '',
    user: { getIdToken: async () => 'token' },
    console: { error() {} }, updateNotify,
    setNotify: update => { context.notify = update(context.notify); },
    setPending: value => { context.pending = value; },
    setNotifyError: value => { context.error = value; },
  });
  vm.runInContext(source.slice(start, end), context);
  return context;
}

test('switch updates optimistically, blocks concurrent changes and keeps successful state', async () => {
  let finish;
  let request;
  const context = fixture(options => { request = options; return new Promise(resolve => { finish = resolve; }); });
  const pending = context.toggleNotify('reminders');
  assert.equal(context.pending, true);
  assert.equal(context.notify.reminders, false);
  assert.equal(context.notify.briefing, true);
  assert.deepEqual({ ...request.notify }, { reminders: false });
  await context.toggleNotify('briefing');
  assert.equal(context.notify.briefing, true);
  finish({ kind: 'ok' });
  await pending;
  assert.equal(context.pending, false);
  assert.equal(context.notify.reminders, false);
  assert.equal(context.error, '');
});

test('failed saves restore the switch and show a retry or auth error', async () => {
  for (const kind of ['error', 'auth']) {
    const context = fixture(async () => ({ kind }));
    await context.toggleNotify('briefing');
    assert.equal(context.notify.briefing, true);
    assert.equal(context.notify.reminders, true);
    assert.equal(context.pending, false);
    assert.match(context.error, kind === 'auth' ? /登入已失效/ : /儲存失敗/);
  }
  const thrown = fixture(async () => { throw new Error('offline'); });
  await thrown.toggleNotify('reminders');
  assert.equal(thrown.notify.reminders, true);
  assert.equal(thrown.pending, false);
  assert.match(thrown.error, /儲存失敗/);
});
