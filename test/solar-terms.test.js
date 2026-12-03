const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { SOLAR_TERMS, getSolarTermForDate } = require('../core/solarTerms');
const { postDailyNews, postSolarTermPush } = require('../index.js');

const SOLAR_DAY = new Date('2026-11-21T16:00:00.000Z');
const PLAIN_DAY = new Date('2026-11-20T16:00:00.000Z');

function fakeClient() {
  const sent = [];
  return { sent, client: { channels: { fetch: async () => ({ send: async text => { sent.push(text); } }) } } };
}

test('solar term table maps dates to names and returns null otherwise', () => {
  assert.equal(getSolarTermForDate('2026-11-22'), '小雪');
  assert.equal(getSolarTermForDate('2026-11-21'), null);
  assert.equal(getSolarTermForDate('2027-12-22'), '冬至');
  assert.equal(getSolarTermForDate('2028-01-05'), null);
  assert.equal(getSolarTermForDate('constructor'), null);
  assert.equal(getSolarTermForDate(undefined), null);
});

test('solar term table has 24 unique terms per year, 48 in total', () => {
  const entries = Object.entries(SOLAR_TERMS);
  assert.equal(entries.length, 48);
  for (const year of ['2026', '2027']) {
    const names = entries.filter(([date]) => date.startsWith(year)).map(([, name]) => name);
    assert.equal(names.length, 24);
    assert.equal(new Set(names).size, 24);
  }
  assert.equal(new Set(entries.map(([date]) => date)).size, 48);
  for (const [date] of entries) assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
});

test('getSolarTermPushUserIds picks subscribed users with solarTerms exactly true, limited to 200', async () => {
  const source = fs.readFileSync(require.resolve('../db.js'), 'utf8');
  const start = source.indexOf('async function getSolarTermPushUserIds(');
  const end = source.indexOf('async function getNotificationPreferences', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const docs = [
    ['on', { push_subscriptions: [{ endpoint: 'e' }], notify: { solarTerms: true } }],
    ['off', { push_subscriptions: [{ endpoint: 'e' }], notify: { solarTerms: false } }],
    ['default', { push_subscriptions: [{ endpoint: 'e' }] }],
    ['truthy', { push_subscriptions: [{ endpoint: 'e' }], notify: { solarTerms: 'true' } }],
    ['nosub', { push_subscriptions: [], notify: { solarTerms: true } }],
    ['nosubfield', { notify: { solarTerms: true } }],
  ].map(([id, data]) => ({ id, data: () => data }));
  const context = vm.createContext({ console: { error() {} }, db: { collection: name => {
    calls.push(['collection', name]);
    return { limit: n => { calls.push(['limit', n]); return { get: async () => ({ docs }) }; } };
  } } });
  vm.runInContext(source.slice(start, end), context);
  assert.deepEqual([...await context.getSolarTermPushUserIds()], ['on']);
  assert.deepEqual(calls, [['collection', 'users'], ['limit', 200]]);

  const failing = vm.createContext({ console: { error() {} }, db: { collection: () => ({ limit: () => ({ get: async () => { throw new Error('offline'); } }) }) } });
  vm.runInContext(source.slice(start, end), failing);
  await assert.rejects(() => failing.getSolarTermPushUserIds(), /offline/);
});

test('postSolarTermPush does nothing on days that are not solar terms', async () => {
  const fake = fakeClient();
  let queried = false;
  const result = await postSolarTermPush({
    client: fake.client, now: PLAIN_DAY, pushConfigured: true,
    getSolarTermPushUserIds: async () => { queried = true; return ['u1']; },
    sendPushToUser: async () => assert.fail('must not push'),
  });
  assert.equal(result, false);
  assert.equal(queried, false);
  assert.equal(fake.sent.length, 0);
});

test('postSolarTermPush does nothing when push is not configured', async () => {
  const result = await postSolarTermPush({
    now: SOLAR_DAY, pushConfigured: false,
    getSolarTermPushUserIds: async () => assert.fail('must not query'),
  });
  assert.equal(result, false);
});

test('postSolarTermPush pushes the term name to each opted-in user on a solar term day', async () => {
  const fake = fakeClient();
  const pushed = [];
  const result = await postSolarTermPush({
    client: fake.client, now: SOLAR_DAY, pushConfigured: true,
    getSolarTermPushUserIds: async () => ['u1', 'u2'],
    sendPushToUser: async ({ userId, payload }) => { pushed.push({ userId, payload: JSON.parse(payload) }); return { sent: 1, removed: 0, failed: 0 }; },
  });
  assert.equal(result, true);
  assert.deepEqual(pushed, ['u1', 'u2'].map(userId => ({
    userId, payload: { title: '今天是小雪', body: '', url: '/#todo', tag: 'solar-term-2026-11-22' },
  })));
  assert.equal(fake.sent.length, 0);
});

test('postSolarTermPush reports failures to the news channel without throwing', async t => {
  const errors = t.mock.method(console, 'error', () => {});

  let fake = fakeClient();
  let result = await postSolarTermPush({
    client: fake.client, now: SOLAR_DAY, pushConfigured: true,
    getSolarTermPushUserIds: async () => { throw new Error('firestore offline'); },
    sendPushToUser: async () => assert.fail('must not push'),
  });
  assert.equal(result, false);
  assert.equal(fake.sent.length, 1);
  assert.match(fake.sent[0], /節氣推播失敗[\s\S]*firestore offline/);
  assert.ok(errors.mock.callCount() > 0);

  fake = fakeClient();
  const pushed = [];
  result = await postSolarTermPush({
    client: fake.client, now: SOLAR_DAY, pushConfigured: true,
    getSolarTermPushUserIds: async () => ['u1', 'u2', 'u3'],
    sendPushToUser: async ({ userId }) => {
      pushed.push(userId);
      if (userId === 'u1') throw new Error('push exploded');
      return { sent: 0, removed: 0, failed: userId === 'u2' ? 1 : 0 };
    },
  });
  assert.equal(result, false);
  assert.deepEqual(pushed, ['u1', 'u2', 'u3']);
  assert.equal(fake.sent.length, 1);
  assert.match(fake.sent[0], /u1[\s\S]*push exploded[\s\S]*u2/);

  result = await postSolarTermPush({
    client: { channels: { fetch: async () => { throw new Error('discord down'); } } },
    now: SOLAR_DAY, pushConfigured: true,
    getSolarTermPushUserIds: async () => { throw new Error('firestore offline'); },
  });
  assert.equal(result, false);
});

test('a failing solar term push does not affect the daily news', async t => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  const news = fakeClient();
  const solar = fakeClient();
  const report = { report_date: '2026-11-22', main_message: '# 📰 每日情報｜2026/11/22\n\n📈 財經', ai_radar: [] };
  const [newsResult, solarResult] = await Promise.all([
    postDailyNews({
      client: news.client, pushBriefing: true, pushConfigured: true,
      timeouts: { report: 500, overnight: 500, storage: 500, send: 500 },
      fetchDailyNewsReport: async () => report,
      buildOvernightMarketBlock: async () => '🌙 **隔夜盤勢**\n道瓊 1',
      saveDailyNewsReport: async () => {},
      upsertNewsTrendSignals: async () => {},
      getPushUserIds: async () => ['u1'],
      sendPushToUser: async () => ({ sent: 1, removed: 0, failed: 0 }),
    }),
    postSolarTermPush({
      client: solar.client, now: SOLAR_DAY, pushConfigured: true,
      getSolarTermPushUserIds: async () => { throw new Error('solar failed'); },
    }),
  ]);
  assert.equal(newsResult, true);
  assert.equal(solarResult, false);
  assert.equal(news.sent.length, 1);
  assert.match(news.sent[0], /財經/);
  assert.doesNotMatch(news.sent[0], /節氣推播失敗/);
  assert.match(solar.sent[0], /節氣推播失敗/);
});
