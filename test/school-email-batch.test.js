const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');
const start = source.indexOf('async function fetchNtustEmails(');
const code = source.slice(start, source.indexOf('async function sendDailyEmailSummary(', start));
const matchStart = source.indexOf('function matchesEmailTarget(');
const matchCode = source.slice(matchStart, source.indexOf('function resolveEmailFollowUpContext(', matchStart));
const stripStart = source.indexOf('function stripHtml(');
const stripCode = source.slice(stripStart, source.indexOf('function getHeaderValue(', stripStart));
let batchCalls = 0;
let released = 0;
let loggedOut = 0;
let unread = Array.from({ length: 222 }, (_, i) => i + 1);
let fetchError = null;
class FakeImapFlow {
  async connect() {}
  async getMailboxLock() { return { release: () => { released++; } }; }
  async search(query) { assert.deepEqual(JSON.parse(JSON.stringify(query)), { seen: false }); return unread; }
  async fetchOne() { throw new Error('Must use batch fetch'); }
  async fetchAll(range, query) {
    batchCalls++;
    assert.deepEqual(Array.from(range), unread.slice(-15));
    assert.equal(query.source, true);
    if (fetchError) throw fetchError;
    return range.map(seq => ({ seq, source: String(seq) }));
  }
  async logout() { loggedOut++; }
}
const context = vm.createContext({
  process: { env: { NTUST_USER: 'test', NTUST_PASS: 'test' } },
  console: { log() {}, error() {} },
  ImapFlow: FakeImapFlow,
  simpleParser: async text => text === '221'
    ? { subject: `公告 ${text}`, from: { text: '教務處' }, html: '<p>期中考<b>延後</b></p><p>詳見&nbsp;公告</p>' }
    : { subject: `公告 ${text}`, from: { text: '教務處' }, text: `內容 ${text}` },
});
vm.runInContext(`${stripCode}\n${matchCode}\n${code}`, context);

async function run() {
  const emails = await context.fetchNtustEmails();
  assert.equal(batchCalls, 1);
  assert.equal(emails.length, 15);
  assert.equal(emails[0].sourceId, '208');
  assert.equal(emails[14].sourceId, '222');
  assert.equal(emails[13].body, '期中考 延後 詳見 公告');
  assert.equal(emails[13].snippet, '期中考 延後 詳見 公告');
  const selected = await context.fetchNtustEmails({ target: { subject: '公告 222', sender: '教務處' } });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].body, '內容 222');
  unread = [];
  assert.equal((await context.fetchNtustEmails()).length, 0);
  assert.equal(batchCalls, 2);
  unread = [1];
  fetchError = new Error('download failed');
  await assert.rejects(context.fetchNtustEmails(), /download failed/);
  assert.equal(released, 4);
  assert.equal(loggedOut, 4);
  console.log('school email batch tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
