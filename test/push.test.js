const assert = require('node:assert/strict');
const { isAllowedPushEndpoint, isLateReminder, buildReminderPayload, buildBriefingPayload, buildSolarTermPayload, sendPushToUser } = require('../core/push');

(async () => {
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/1',
    'https://updates.push.services.mozilla.com/wpush/v2/1',
    'https://api.push.apple.com/3/device/1',
    'https://wns.notify.windows.com/?token=1',
  ]) assert.equal(isAllowedPushEndpoint(endpoint), true, endpoint);
  for (const endpoint of [
    'http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x',
    'https://push.apple.com.evil.com/x', 'https://evil.com/x',
    'https://fcm.googleapis.com:444/x', 'https://name@fcm.googleapis.com/x',
    'https://fcm.googleapis.com/' + 'x'.repeat(1000), '', null,
  ]) assert.equal(isAllowedPushEndpoint(endpoint), false, String(endpoint));

  assert.deepEqual(buildBriefingPayload({ reportDate: '2027-01-09' }), {
    title: '今日情報已更新', body: '1/9 的新聞重點已整理好', url: '/#briefing', tag: 'briefing-2027-01-09',
  });

  assert.deepEqual(buildSolarTermPayload({ name: '小雪', date: '2026-11-22' }), {
    title: '今天是小雪', body: '', url: '/#todo', tag: 'solar-term-2026-11-22',
  });

  const now = new Date('2026-11-09T02:00:00.000Z');
  assert.equal(isLateReminder({ scheduledAtMs: now.getTime() - 120000, now }), false);
  assert.equal(isLateReminder({ scheduledAtMs: now.getTime() - 120001, now }), true);
  const reminder = { id: 'r1', content: '喝水', scheduled_at_ms: now.getTime() - 120000 };
  assert.deepEqual(buildReminderPayload({ reminder, now }), {
    title: '喝水', body: '', url: '/#todo', tag: 'r1',
  });
  assert.deepEqual(buildReminderPayload({ reminder: { ...reminder, scheduled_at_ms: now.getTime() - 120001 }, now }), {
    title: '喝水', body: '延遲送達', url: '/#todo', tag: 'r1',
  });

  const urls = [
    'https://fcm.googleapis.com/ok',
    'https://fcm.googleapis.com/gone404',
    'https://api.push.apple.com/gone410',
    'https://wns.notify.windows.com/fail500',
    'http://localhost/private',
  ];
  const sent = [];
  const removed = [];
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  let result;
  try {
    result = await sendPushToUser({
      userId: 'u1', payload: '{"title":"hello"}',
      getSubscriptions: async userId => { assert.equal(userId, 'u1'); return urls.map(endpoint => ({ endpoint, keys: {} })); },
      removeSubscription: async (userId, endpoint) => { assert.equal(userId, 'u1'); removed.push(endpoint); },
      sendNotification: async (sub, payload) => {
        assert.equal(payload, '{"title":"hello"}');
        sent.push(sub.endpoint);
        if (sub.endpoint.endsWith('gone404')) throw Object.assign(new Error('gone'), { statusCode: 404 });
        if (sub.endpoint.endsWith('gone410')) throw Object.assign(new Error('gone'), { statusCode: 410 });
        if (sub.endpoint.endsWith('fail500')) throw Object.assign(new Error('temporary'), { statusCode: 500 });
      },
    });
  } finally { console.error = originalError; }
  assert.deepEqual(result, { sent: 1, removed: 3, failed: 1 });
  assert.deepEqual(sent, urls.slice(0, 4));
  assert.deepEqual(removed, [urls[1], urls[2], urls[4]]);
  assert.equal(errors.length, 1);

  console.log('push tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
