const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { normalizeEmailSource, resolveEmailFollowUpContext } = require('../index.js');

const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');
const queryCode = source.slice(source.indexOf('async function handleQueryEmail('), source.indexOf('// ─── Gemini：分類訊息'));
const dailyStart = source.indexOf('async function sendDailyEmailSummary(');
const dailyCode = source.slice(dailyStart, source.indexOf('\nclient.once(', dailyStart));
const calls = [];
const summaries = [];
const email = { subject: '選課截止通知', sender: '教務處', body: '加退選於 9/21 下午五點截止', snippet: '選課通知', sourceId: '1' };
const context = vm.createContext({
  process: { env: { NTUST_USER: 'test', NTUST_PASS: 'test' } },
  console: { log() {}, error() {} },
  normalizeEmailSource,
  fetchNtustEmails: async options => { calls.push(options); return [email]; },
  geminiWithRetry: async request => {
    assert.match(request.contents, /學校|台科大/);
    assert.doesNotMatch(request.contents, /個人 Gmail/);
    calls.push(request.contents);
    return { text: '9/21 下午五點' };
  },
  EMAIL_CHANNEL_ID: 'school-channel',
  client: { channels: { fetch: async id => { assert.equal(id, 'school-channel'); return { send: async () => {} }; } } },
  getTaipeiDateString: () => '2026/09/18',
  getDailyEmailId: () => 'school-email-1',
  parseGeminiJson: () => ({ sections: [] }),
  normalizeDailyEmailSummary: (parsed, date, sources, emails) => ({ sections: [], sources, emails }),
  filterDailyEmailSummaryForReport: async summary => ({ summary, reportItems: [] }),
  sendDailyEmailSummaryMessages: async (channel, summary) => { summaries.push(summary); },
  markDailyEmailReports: async () => {},
});
vm.runInContext(`${queryCode}\n${dailyCode}`, context);

async function run() {
  assert.doesNotMatch(source, /google\.gmail\(/);
  assert.doesNotMatch(fs.readFileSync(require.resolve('../google-auth.js'), 'utf8'), /auth\/gmail/);
  assert.match(await context.handleQueryEmail(false, '查信件'), /台科大信箱未讀信件/);
  assert.equal(calls.length, 1);
  assert.match(await context.handleQueryEmail(false, '查個人 Gmail'), /功能已移除/);
  assert.equal(calls.length, 1);
  assert.match(await context.handleQueryEmail(false, '選課截止具體時間'), /9\/21 下午五點/);
  assert.match(calls.at(-1), /選課截止具體時間/);
  assert.match(calls.at(-1), /不可猜測/);
  const target = { subject: email.subject, sender: email.sender };
  await context.handleQueryEmail(true, '第1封展開', { source: 'school', target });
  assert.equal(calls.at(-2).target, target);
  await context.sendDailyEmailSummary();
  assert.equal(summaries[0].sources.length, 1);
  assert.equal(summaries[0].sources[0].name, '學校信箱');
  assert.equal(summaries[0].sources[0].count, 1);
  assert.equal(summaries[0].emails[0].source, '學校信箱');
  context.fetchNtustEmails = async () => { throw new Error('IMAP unavailable'); };
  assert.match(await context.handleQueryEmail(), /查詢台科大信件失敗/);
  await context.sendDailyEmailSummary();
  assert.equal(summaries[1].sources[0].status, 'error');
  assert.equal(summaries[1].sources[0].errorMessage, 'IMAP unavailable');
  const legacy = '# 每日郵件播報\n1. 個人通知\n來源：個人 Gmail｜通知';
  const legacyContext = resolveEmailFollowUpContext('第1封展開', legacy);
  assert.match(await context.handleQueryEmail(true, '第1封展開', legacyContext), /功能已移除/);
  console.log('school email only tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
