const assert = require('node:assert/strict');
const { createReminder } = require('../core/reminders');

(async () => {
  const saved = [];
  const parse = async () => ({ task: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00' });
  const ok = await createReminder({ userId: 'u', text: 'x', reminderId: 'r1', parseReminderTime: parse, saveReminder: async d => { saved.push(d); } });
  assert.deepEqual(ok, { ok: true, task: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00' });
  assert.deepEqual(saved, [{ reminderId: 'r1', content: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00', userId: 'u' }]);

  saved.length = 0;
  const bad = await createReminder({ userId: 'u', text: 'x', reminderId: 'r2', parseReminderTime: async () => null, saveReminder: async d => { saved.push(d); } });
  assert.deepEqual(bad, { ok: false, error: 'unparsable_time' });
  assert.equal(saved.length, 0);

  const origError = console.error;
  console.error = () => {};
  let failed;
  try {
    failed = await createReminder({ userId: 'u', text: 'x', reminderId: 'r3', parseReminderTime: parse, saveReminder: async () => { throw new Error('offline'); } });
  } finally { console.error = origError; }
  assert.deepEqual(failed, { ok: false, error: 'save_failed' });

  saved.length = 0;
  const recurring = await createReminder({
    userId: 'u', text: '每個節氣提醒我', reminderId: 'r4',
    parseReminderTime: async () => ({ task: '節氣', scheduledAt: '2026-11-22T08:00:00+08:00', recurring: true }),
    saveReminder: async d => { saved.push(d); },
  });
  assert.deepEqual(recurring, { ok: false, error: 'recurring_unsupported' });
  assert.equal(saved.length, 0);
  const notRecurring = await createReminder({
    userId: 'u', text: 'x', reminderId: 'r5',
    parseReminderTime: async () => ({ task: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00', recurring: false }),
    saveReminder: async d => { saved.push(d); },
  });
  assert.equal(notRecurring.ok, true);
  assert.equal(saved.length, 1);
  console.log('core reminders tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
