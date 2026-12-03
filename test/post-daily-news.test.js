const assert = require('node:assert/strict');
const { postDailyNews } = require('../index.js');

const hang = () => new Promise(() => {});
const timeouts = { report: 50, overnight: 50, storage: 50, send: 50 };

function fakeClient() {
  const sent = [];
  return { sent, client: { channels: { fetch: async () => ({ send: async text => { sent.push(text); } }) } } };
}

const report = { report_date: '2026-10-15', main_message: '# 📰 每日情報｜2026/10/15\n\n📈 財經', ai_radar: [] };

async function run() {
  // Firestore 卡住：仍要發出新聞並附上未保存警告（回傳成功）
  let fake = fakeClient();
  const okResult = await postDailyNews({
    client: fake.client, timeouts,
    fetchDailyNewsReport: async () => report,
    buildOvernightMarketBlock: async () => '🌙 **隔夜盤勢**\n道瓊 1',
    saveDailyNewsReport: hang,
    upsertNewsTrendSignals: async () => {},
  });
  assert.equal(okResult, true);
  assert.equal(fake.sent.length, 1);
  assert.match(fake.sent[0], /隔夜盤勢[\s\S]*財經[\s\S]*趨勢紀錄未保存/);

  // 隔夜盤勢卡住：顯示暫無資料，新聞照發
  fake = fakeClient();
  await postDailyNews({
    client: fake.client, timeouts,
    fetchDailyNewsReport: async () => report,
    buildOvernightMarketBlock: hang,
    saveDailyNewsReport: async () => {},
    upsertNewsTrendSignals: async () => {},
  });
  assert.match(fake.sent[0], /隔夜盤勢\*\*\n暫無資料/);

  // 報告產生卡住：頻道收到失敗通知
  fake = fakeClient();
  const failResult = await postDailyNews({
    client: fake.client, timeouts,
    fetchDailyNewsReport: hang,
    buildOvernightMarketBlock: async () => '',
    saveDailyNewsReport: async () => {},
    upsertNewsTrendSignals: async () => {},
  });
  assert.equal(fake.sent.length, 1);
  assert.equal(failResult, false);
  assert.match(fake.sent[0], /⚠️ 每日情報發送失敗：產生每日情報逾時/);
}

run().then(() => process.exit(0)).catch(error => {
  console.error(error);
  process.exit(1);
});
