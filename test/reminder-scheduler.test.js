const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');
const start = source.indexOf('  // ⏰ 每分鐘檢查過期提醒');
const end = source.indexOf('  // ⏰ 每小時執行一次 Firestore Health Check', start);
assert.ok(start >= 0 && end > start);

function harness() {
  const messages = [];
  const operations = [];
  const errors = [];
  const cleanups = [];
  const chatCleanups = [];
  let check;
  const channel = {
    send: async text => { messages.push(text); operations.push('send'); },
  };
  const context = vm.createContext({
    console: { error: (...args) => errors.push(args) },
    cron: { schedule: (expression, callback) => {
      assert.equal(expression, '* * * * *');
      check = callback;
    } },
    REMINDER_CHANNEL_ID: 'reminders',
    client: { channels: { fetch: async id => {
      assert.equal(id, 'reminders');
      return channel;
    } } },
    getDueReminders: async () => { throw new Error('14 UNAVAILABLE: connect ETIMEDOUT private-endpoint:443'); },
    processDueReminders: require('../core/reminders').processDueReminders,
    isLateReminder: require('../core/push').isLateReminder,
    buildReminderPayload: require('../core/push').buildReminderPayload,
    sendPushToUser: require('../core/push').sendPushToUser,
    pushConfigured: false,
    getNotificationPreferences: async () => ({ reminders: true, briefing: true }),
    getPushSubscriptions: async () => [],
    removePushSubscription: async () => {},
    webPush: { sendNotification: async () => {} },
    claimReminder: async id => { operations.push(`claim:${id}`); return true; },
    releaseReminder: async id => operations.push(`release:${id}`),
    deleteExpiredSentReminders: async cutoff => { cleanups.push(cutoff); return 0; },
    deleteExpiredChatRecords: async cutoff => { chatCleanups.push(cutoff); return 0; },
    deleteReminder: async id => operations.push(`delete:${id}`),
    sendLongChannel: async (ch, text) => ch.send(text),
  });
  vm.runInContext(source.slice(start, end), context);
  return { check: () => check(), context, channel, messages, operations, errors, cleanups, chatCleanups };
}

async function run() {
  const outage = harness();
  await outage.check();
  await outage.check();
  assert.equal(outage.messages.length, 0);
  await outage.check();
  assert.equal(outage.messages.length, 1);
  assert.match(outage.messages[0], /連續失敗 3 次/);
  assert.doesNotMatch(outage.messages[0], /UNAVAILABLE|ETIMEDOUT|private-endpoint/);
  for (let i = 0; i < 5; i++) await outage.check();
  assert.equal(outage.messages.length, 1);
  assert.equal(outage.errors.length, 8);
  outage.context.getDueReminders = async () => [];
  await outage.check();
  await outage.check();
  assert.equal(outage.messages.length, 2);
  assert.match(outage.messages[1], /恢復正常/);
  outage.context.getDueReminders = async () => { throw new Error('offline again'); };
  await outage.check();
  await outage.check();
  assert.equal(outage.messages.length, 2);
  await outage.check();
  assert.equal(outage.messages.length, 3);

  const intermittent = harness();
  await intermittent.check();
  await intermittent.check();
  intermittent.context.getDueReminders = async () => [];
  await intermittent.check();
  intermittent.context.getDueReminders = async () => { throw new Error('offline'); };
  await intermittent.check();
  await intermittent.check();
  assert.equal(intermittent.messages.length, 0);

  const overlap = harness();
  let release;
  let polls = 0;
  overlap.context.getDueReminders = () => {
    polls += 1;
    return new Promise(resolve => { release = resolve; });
  };
  const pending = overlap.check();
  await overlap.check();
  await overlap.check();
  assert.equal(polls, 1);
  release([]);
  await pending;
  overlap.context.getDueReminders = async () => { polls += 1; return []; };
  await overlap.check();
  assert.equal(polls, 2);
  assert.equal(overlap.messages.length, 0);

  const notificationFailure = harness();
  notificationFailure.channel.send = async () => { throw new Error('Discord offline'); };
  for (let i = 0; i < 3; i++) await notificationFailure.check();
  assert.equal(notificationFailure.errors.length, 4);
  notificationFailure.channel.send = async text => notificationFailure.messages.push(text);
  await notificationFailure.check();
  await notificationFailure.check();
  assert.equal(notificationFailure.messages.length, 1);
  notificationFailure.channel.send = async () => { throw new Error('Discord offline'); };
  notificationFailure.context.getDueReminders = async () => [];
  await notificationFailure.check();
  await notificationFailure.check();
  assert.equal(notificationFailure.errors.length, 7);

  const delivery = harness();
  delivery.context.getDueReminders = async () => [{ id: 'r1', status: 'pending', author_id: 'user', content: 'task' }];
  await delivery.check();
  assert.deepEqual(delivery.operations, ['claim:r1', 'send']);
  assert.match(delivery.messages[0], /提醒時間到.*\n📝 內容：task/);
  delivery.channel.send = async () => { throw new Error('delivery failed'); };
  await delivery.check();
  assert.deepEqual(delivery.operations, ['claim:r1', 'send', 'claim:r1', 'release:r1']);
  assert.equal(delivery.errors.length, 1);

  const mixed = harness();
  mixed.context.getDueReminders = async () => [
    { id: 'sent', status: 'sent', author_id: 'user', content: 'old' },
    { id: 'app', status: 'pending', author_id: null, content: 'app only' },
    { id: 'bot', author_id: 'user', content: 'legacy' },
  ];
  await mixed.check();
  assert.deepEqual(mixed.operations, ['claim:app', 'claim:bot', 'send']);
  assert.equal(mixed.messages.length, 1);
  assert.match(mixed.messages[0], /legacy/);

  const lost = harness();
  lost.context.claimReminder = async id => { lost.operations.push(`claim:${id}`); return false; };
  lost.context.getDueReminders = async () => [{ id: 'r1', status: 'pending', author_id: 'user', content: 'task' }];
  await lost.check();
  assert.deepEqual(lost.operations, ['claim:r1']);

  const cleanup = harness();
  const RealDate = Date;
  const atMinute = minute => {
    const fixed = new RealDate(2026, 10, 9, 12, minute, 0).getTime();
    cleanup.context.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixed])); }
      static now() { return fixed; }
    };
  };
  cleanup.context.getDueReminders = async () => [];
  atMinute(5);
  await cleanup.check();
  assert.equal(cleanup.cleanups.length, 0);
  assert.equal(cleanup.chatCleanups.length, 0);
  atMinute(0);
  await cleanup.check();
  assert.equal(cleanup.cleanups.length, 1);
  assert.equal(cleanup.chatCleanups.length, 1);
  assert.equal(cleanup.context.Date.now() - cleanup.cleanups[0].getTime(), 7 * 24 * 60 * 60 * 1000);
  assert.equal(cleanup.context.Date.now() - cleanup.chatCleanups[0].getTime(), 7 * 24 * 60 * 60 * 1000);
  cleanup.context.deleteExpiredSentReminders = async () => { throw new Error('cleanup failed'); };
  await cleanup.check();
  assert.equal(cleanup.errors.length, 1);
  assert.equal(cleanup.messages.length, 0);

  const push = harness();
  push.context.pushConfigured = true;
  const lateAt = Date.now() - 121000;
  push.context.getDueReminders = async () => [{
    id: 'push-1', status: 'pending', author_id: 'discord-user', user_id: 'app-user', content: 'task', scheduled_at_ms: lateAt,
  }];
  push.context.getPushSubscriptions = async () => [{ endpoint: 'https://fcm.googleapis.com/send/1', keys: {} }];
  const pushCalls = [];
  push.context.webPush = { sendNotification: async (sub, payload, options) => {
    pushCalls.push({ sub, payload, options });
    push.operations.push('push');
    throw Object.assign(new Error('push offline'), { statusCode: 500 });
  } };
  const originalError = console.error;
  console.error = () => {};
  try { await push.check(); } finally { console.error = originalError; }
  assert.deepEqual(push.operations, ['claim:push-1', 'send', 'push']);
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].sub.endpoint, 'https://fcm.googleapis.com/send/1');
  assert.deepEqual({ ...pushCalls[0].options }, { TTL: 3600, timeout: 10000 });
  assert.match(push.messages[0], /^（延遲送達）⏰/);
  assert.equal(push.errors.length, 0);

  const disabled = harness();
  disabled.context.pushConfigured = true;
  disabled.context.getDueReminders = push.context.getDueReminders;
  disabled.context.getNotificationPreferences = async () => ({ reminders: false, briefing: true });
  disabled.context.sendPushToUser = async () => { disabled.operations.push('push'); };
  await disabled.check();
  assert.deepEqual(disabled.operations, ['claim:push-1', 'send']);

  const preferenceFailure = harness();
  preferenceFailure.context.pushConfigured = true;
  preferenceFailure.context.getDueReminders = push.context.getDueReminders;
  preferenceFailure.context.getNotificationPreferences = async () => { throw new Error('settings offline'); };
  preferenceFailure.context.sendPushToUser = async () => { preferenceFailure.operations.push('push'); };
  await preferenceFailure.check();
  assert.deepEqual(preferenceFailure.operations, ['claim:push-1', 'send']);
  assert.equal(preferenceFailure.errors.length, 1);

  const discordFirst = harness();
  discordFirst.context.pushConfigured = true;
  discordFirst.context.getDueReminders = push.context.getDueReminders;
  discordFirst.channel.send = async () => { discordFirst.operations.push('send'); throw new Error('Discord offline'); };
  discordFirst.context.sendPushToUser = async () => { discordFirst.operations.push('push'); };
  await discordFirst.check();
  assert.deepEqual(discordFirst.operations, ['claim:push-1', 'send', 'release:push-1']);

  const fixedNow = new Date(2026, 10, 9, 12, 5).getTime();
  async function checkAppPush({ ageMs = 60000, result, authorId = null, enabled = true, subscriptionFailure = false, configured = true, preferenceFailure = false }) {
    const scenario = harness();
    scenario.context.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [fixedNow])); }
      static now() { return fixedNow; }
    };
    scenario.context.pushConfigured = configured;
    scenario.context.getDueReminders = async () => [{
      id: 'app-push', status: 'pending', author_id: authorId, user_id: 'app-user',
      content: 'task', scheduled_at_ms: fixedNow - ageMs,
    }];
    scenario.context.getNotificationPreferences = async () => {
      if (preferenceFailure) throw new Error('settings offline');
      return { reminders: enabled };
    };
    scenario.context.sendPushToUser = async () => {
      scenario.operations.push('push');
      return result;
    };
    if (subscriptionFailure) {
      scenario.context.sendPushToUser = require('../core/push').sendPushToUser;
      scenario.context.getPushSubscriptions = async () => { throw new Error('subscriptions offline'); };
    }
    const originalError = console.error;
    console.error = () => {};
    try { await scenario.check(); } finally { console.error = originalError; }
    return scenario;
  }

  const failedPush = await checkAppPush({ result: { sent: 0, failed: 1 } });
  assert.deepEqual(failedPush.operations, ['claim:app-push', 'push', 'release:app-push']);
  const partialPush = await checkAppPush({ result: { sent: 1, failed: 1 } });
  assert.deepEqual(partialPush.operations, ['claim:app-push', 'push']);
  const noSubscriptions = await checkAppPush({ result: { sent: 0, failed: 0 } });
  assert.deepEqual(noSubscriptions.operations, ['claim:app-push', 'push']);
  const disabledPush = await checkAppPush({ result: { sent: 0, failed: 1 }, enabled: false });
  assert.deepEqual(disabledPush.operations, ['claim:app-push']);
  const expiredPush = await checkAppPush({ result: { sent: 0, failed: 1 }, ageMs: 30 * 60 * 1000 + 1 });
  assert.deepEqual(expiredPush.operations, ['claim:app-push', 'push']);
  assert.ok(expiredPush.errors.some(args => String(args[0]).includes('推播重試逾時')));
  const boundaryPush = await checkAppPush({ result: { sent: 0, failed: 1 }, ageMs: 30 * 60 * 1000 });
  assert.deepEqual(boundaryPush.operations, ['claim:app-push', 'push', 'release:app-push']);
  const discordPush = await checkAppPush({ result: { sent: 0, failed: 1 }, authorId: 'discord-user' });
  assert.deepEqual(discordPush.operations, ['claim:app-push', 'send', 'push']);
  const subscriptionFailure = await checkAppPush({ subscriptionFailure: true });
  assert.deepEqual(subscriptionFailure.operations, ['claim:app-push', 'release:app-push']);
  const settingsFailure = await checkAppPush({ preferenceFailure: true });
  assert.deepEqual(settingsFailure.operations, ['claim:app-push', 'release:app-push']);
  const unconfiguredPush = await checkAppPush({ result: { sent: 0, failed: 1 }, configured: false });
  assert.deepEqual(unconfiguredPush.operations, ['claim:app-push']);
  console.log('reminder scheduler tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
