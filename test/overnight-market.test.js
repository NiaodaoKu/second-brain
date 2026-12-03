const assert = require('node:assert/strict');
const {
  parseUsIndexQuote,
  parseTaifexNightSession,
  renderOvernightMarket,
  insertOvernightMarket,
  buildOvernightMarketBlock,
} = require('../index.js');

async function run() {
  const quote = parseUsIndexQuote({ chart: { result: [{ indicators: { quote: [{ close: [100, 200, null] }] } }] } });
  assert.equal(quote.close, 200);
  assert.equal(quote.changePercent, 100);
  assert.equal(parseUsIndexQuote({ chart: { result: [] } }), null);

  const csv = [
    '交易日期,契約,到期月份(週別),開盤價,最高價,最低價,收盤價,漲跌價,漲跌%,成交量,結算價,未沖銷契約數,最後最佳買價,最後最佳賣價,歷史最高價,歷史最低價,是否因訊息面暫停交易,交易時段,價差對單式委託成交量',
    '2026/10/14,TX,202610  ,48433,48873,48357,48755,363,0.75%,21801,-,-,48743,48755,50265,39852,,盤後,,',
    '2026/10/14,TX,202611  ,48676,49007,48585,48901,294,0.60%,1047,-,-,48897,48916,50440,44435,,盤後,,',
  ].join('\n');
  assert.deepEqual(parseTaifexNightSession(csv), { date: '2026/10/14', close: 48755, change: 363, changePercent: '0.75%' });
  assert.equal(parseTaifexNightSession('交易日期,契約'), null);

  const block = renderOvernightMarket([
    { label: '道瓊', quote: { close: 51670.1, changePercent: -0.35 } },
    { label: '費半', quote: null },
  ], { close: 48755, change: 363, changePercent: '0.75%' });
  assert.match(block, /🟢▼ 道瓊 51,670\.1（-0\.35%）\n⚪ 費半 暫無資料/);
  assert.match(block, /🔴▲ 台指期夜盤 48,755（\+363，\+0\.75%）/);
  assert.match(renderOvernightMarket([], null), /台指期夜盤 暫無資料/);

  const merged = insertOvernightMarket('# 📰 每日情報｜2026/10/14\n\n📈 財經', '🌙 **隔夜盤勢**');
  assert.match(merged, /^# 📰 每日情報｜2026\/10\/14\n\n🌙 \*\*隔夜盤勢\*\*\n\n📈 財經$/);

  const failing = await buildOvernightMarketBlock(new Date(), async () => { throw new Error('network down'); });
  assert.match(failing, /道瓊 暫無資料/);
  assert.match(failing, /台指期夜盤 暫無資料/);
}

run().then(() => process.exit(0)).catch(error => {
  console.error(error);
  process.exit(1);
});
