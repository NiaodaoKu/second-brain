const assert = require('node:assert/strict');
const {
  normalizeEmailSource,
  parseDailyEmailBroadcastItems,
  resolveEmailFollowUpContext,
} = require('../index.js');

const schoolBroadcast = `# 📬 每日郵件播報｜2026/09/07
來源狀態：
個人 Gmail：0 封重要未讀
學校信箱：1 封未讀

🔴 高優先注意
1. 重要公告
   來源：學校信箱｜教務處 <office@ntust.edu.tw>
   重點：請留意公告內容`;

const mixedBroadcast = `${schoolBroadcast}

2. 個人通知
   來源：個人 Gmail｜通知 <notice@example.com>
   重點：通知內容`;

assert.equal(normalizeEmailSource('台科大信箱'), 'school');
assert.equal(normalizeEmailSource('個人 Gmail'), 'personal');

assert.deepEqual(parseDailyEmailBroadcastItems(schoolBroadcast), [
  {
    index: 1,
    subject: '重要公告',
    source: '學校信箱',
    sender: '教務處 <office@ntust.edu.tw>',
  },
]);

assert.deepEqual(
  resolveEmailFollowUpContext('這個展開講', schoolBroadcast),
  {
    isBroadcast: true,
    source: 'school',
    target: {
      index: 1,
      subject: '重要公告',
      source: '學校信箱',
      sender: '教務處 <office@ntust.edu.tw>',
    },
    ambiguous: false,
  }
);

const selected = resolveEmailFollowUpContext('第2封展開講', mixedBroadcast);
assert.equal(selected.source, 'personal');
assert.equal(selected.target.subject, '個人通知');

const ambiguous = resolveEmailFollowUpContext('這個展開講', mixedBroadcast);
assert.equal(ambiguous.isBroadcast, true);
assert.equal(ambiguous.source, 'school');
assert.equal(ambiguous.ambiguous, false);

assert.deepEqual(resolveEmailFollowUpContext('請摘要學校信箱', ''), {
  source: 'school',
  target: null,
  isBroadcast: false,
});

console.log('email follow-up tests passed');
