const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { buildBriefingPayload } = require('../core/push');
const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');

function harness() {
  const events = [];
  const errors = [];
  const context = vm.createContext({
    console: { log() {}, error: (...args) => errors.push(args) },
    setTimeout, clearTimeout,
    NEWS_CHANNEL_ID: 'news',
    client: { channels: { fetch: async () => ({ send: async text => events.push(['discord', text]) }) } },
    fetchDailyNewsReport: async () => ({ report_date: '2026-11-09', main_message: 'news' }),
    buildOvernightMarketBlock: async () => '',
    saveDailyNewsReport: async () => events.push(['save']),
    upsertNewsTrendSignals: async () => events.push(['signals']),
    buildTrendSignalWrites: () => [],
    insertOvernightMarket: text => text,
    appendNewsStorageWarning: text => text + ' warning',
    sendLongChannel: async (channel, text) => channel.send(text),
    pushConfigured: true,
    getPushUserIds: async () => ['u1', 'u2'],
    getPushSubscriptions: async () => [],
    removePushSubscription: async () => {},
    buildBriefingPayload,
    sendPushToUser: async ({ userId, payload, sendNotification }) => {
      events.push(['push', userId, JSON.parse(payload)]);
      await sendNotification({ endpoint: 'https://fcm.googleapis.com/x' }, payload);
    },
    webPush: { sendNotification: async (sub, payload, options) => {
      assert.deepEqual({ ...options }, { TTL: 3600, timeout: 10000 });
    } },
  });
  const start = source.indexOf('function withTimeout(');
  const end = source.indexOf('async function generateAiTrendWeeklyReport', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(source.slice(start, end), context);
  return { context, events, errors };
}

(async () => {
  const ok = harness();
  assert.equal(await ok.context.postDailyNews({ pushBriefing: true }), true);
  assert.deepEqual(ok.events.map(e => e[0]), ['save', 'signals', 'push', 'push', 'discord']);
  assert.deepEqual(ok.events.filter(e => e[0] === 'push').map(e => e[1]), ['u1', 'u2']);
  assert.deepEqual(ok.events.find(e => e[0] === 'push')[2], buildBriefingPayload({ reportDate: '2026-11-09' }));

  const saveFailure = harness();
  saveFailure.context.saveDailyNewsReport = async () => { throw new Error('storage offline'); };
  assert.equal(await saveFailure.context.postDailyNews({ pushBriefing: true }), true);
  assert.deepEqual(saveFailure.events.map(e => e[0]), ['discord']);
  assert.match(saveFailure.events[0][1], /warning/);

  const noReport = harness();
  noReport.context.fetchDailyNewsReport = async () => { throw new Error('generation failed'); };
  assert.equal(await noReport.context.postDailyNews({ pushBriefing: true }), false);
  assert.equal(noReport.events.some(e => e[0] === 'push' || e[0] === 'save'), false);

  const pushFailure = harness();
  pushFailure.context.sendPushToUser = async ({ userId }) => {
    pushFailure.events.push(['push', userId]);
    if (userId === 'u1') throw new Error('push offline');
  };
  assert.equal(await pushFailure.context.postDailyNews({ pushBriefing: true }), true);
  assert.deepEqual(pushFailure.events.filter(e => e[0] === 'push').map(e => e[1]), ['u1', 'u2']);
  assert.equal(pushFailure.events.filter(e => e[0] === 'discord').length, 1);
  assert.equal(pushFailure.errors.length, 1);

  const discordFailure = harness();
  discordFailure.context.sendLongChannel = async () => { throw new Error('Discord offline'); };
  assert.equal(await discordFailure.context.postDailyNews({ pushBriefing: true }), false);
  assert.equal(discordFailure.events.filter(e => e[0] === 'push').length, 2);

  const noVapid = harness();
  noVapid.context.pushConfigured = false;
  noVapid.context.getPushUserIds = async () => { throw new Error('must not read users'); };
  assert.equal(await noVapid.context.postDailyNews({ pushBriefing: true }), true);
  assert.equal(noVapid.events.some(e => e[0] === 'push'), false);
  assert.equal(noVapid.errors.length, 0);

  const manual = harness();
  await manual.context.postDailyNews();
  assert.equal(manual.events.some(e => e[0] === 'push'), false);

  const signalsFailure = harness();
  signalsFailure.context.upsertNewsTrendSignals = async () => { throw new Error('signals offline'); };
  assert.equal(await signalsFailure.context.postDailyNews({ pushBriefing: true }), true);
  assert.equal(signalsFailure.events.filter(e => e[0] === 'push').length, 2);

  let callback;
  const cronCalls = [];
  const cronErrors = [];
  const scheduled = vm.createContext({
    console: { log() {}, error: (...args) => cronErrors.push(args) },
    cron: { schedule: (expression, fn, options) => {
      assert.equal(expression, '0 8 * * *');
      assert.equal(options.timezone, 'Asia/Taipei');
      callback = fn;
    } },
    postDailyNews: async options => { assert.equal(options.pushBriefing, true); cronCalls.push('news'); },
    postSolarTermPush: async () => { cronCalls.push('solar'); },
  });
  const cronStart = source.indexOf("  cron.schedule('0 8 * * *'");
  const cronEnd = source.indexOf("  cron.schedule('10 20 * * 0'", cronStart);
  vm.runInContext(source.slice(cronStart, cronEnd), scheduled);
  await callback();
  assert.deepEqual([...cronCalls].sort(), ['news', 'solar']);

  cronCalls.length = 0;
  scheduled.postSolarTermPush = async () => { cronCalls.push('solar'); throw new Error('solar exploded'); };
  await callback();
  assert.deepEqual([...cronCalls].sort(), ['news', 'solar']);
  assert.equal(cronErrors.length, 1);

  cronCalls.length = 0;
  cronErrors.length = 0;
  scheduled.postSolarTermPush = async () => { cronCalls.push('solar'); };
  scheduled.postDailyNews = async () => { cronCalls.push('news'); throw new Error('news exploded'); };
  scheduled.NEWS_CHANNEL_ID = 'news';
  scheduled.client = { channels: { fetch: async () => ({}) } };
  scheduled.sendLongChannel = async () => {};
  await callback();
  assert.deepEqual([...cronCalls].sort(), ['news', 'solar']);

  const dbSource = fs.readFileSync(require.resolve('../db.js'), 'utf8');
  const dbStart = dbSource.indexOf('async function getPushUserIds(');
  const dbEnd = dbSource.indexOf('async function getPushSubscriptions', dbStart);
  const users = vm.createContext({ console, db: { collection: name => {
    assert.equal(name, 'users');
    return { limit: amount => {
      assert.equal(amount, 200);
      return { get: async () => ({ docs: [
        { id: 'subscribed', data: () => ({ push_subscriptions: [{}] }) },
        { id: 'briefing-disabled', data: () => ({ push_subscriptions: [{}], notify: { briefing: false } }) },
        { id: 'reminders-disabled', data: () => ({ push_subscriptions: [{}], notify: { reminders: false } }) },
        { id: 'empty', data: () => ({ push_subscriptions: [] }) },
        { id: 'missing', data: () => ({}) },
        { id: 'invalid', data: () => ({ push_subscriptions: 'not an array' }) },
      ] }) };
    } };
  } } });
  vm.runInContext(dbSource.slice(dbStart, dbEnd), users);
  assert.deepEqual(Array.from(await users.getPushUserIds()), ['subscribed', 'reminders-disabled']);
  const optedIn = harness();
  optedIn.context.getPushUserIds = users.getPushUserIds;
  await optedIn.context.postDailyNews({ pushBriefing: true });
  assert.deepEqual(optedIn.events.filter(e => e[0] === 'push').map(e => e[1]), ['subscribed', 'reminders-disabled']);
  console.log('briefing scheduler tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
