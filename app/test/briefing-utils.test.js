import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taipeiDate, shiftDate, shortDate, findLatestBriefing, displaySections, cleanMainMessage, safeSources } from '../src/briefing/briefingUtils.js';

test('Taipei date changes at UTC 16:00 and date arithmetic crosses month/year/leap day', () => {
  assert.equal(taipeiDate(new Date('2026-12-31T15:59:59Z')), '2026-12-31');
  assert.equal(taipeiDate(new Date('2026-12-31T16:00:00Z')), '2027-01-01');
  assert.equal(shiftDate('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDate('2026-01-31', 1), '2026-02-01');
  assert.equal(shiftDate('2028-03-01', -1), '2028-02-29');
  assert.equal(shortDate('2026-01-09'), '1/9');
});

test('latest report checks today first and stops on the first document', async () => {
  const dates = [];
  const report = { sections: {} };
  const found = await findLatestBriefing('2027-01-02', async date => {
    dates.push(date);
    return date === '2026-12-31' ? report : null;
  });
  assert.deepEqual(found, { date: '2026-12-31', report });
  assert.deepEqual(dates, ['2027-01-02', '2027-01-01', '2026-12-31']);
  let reads = 0;
  assert.equal((await findLatestBriefing('2026-11-09', async () => { reads++; return report; })).date, '2026-11-09');
  assert.equal(reads, 1);
});

test('fallback looks back at most seven days and propagates read errors', async () => {
  const dates = [];
  assert.deepEqual(await findLatestBriefing('2026-11-09', async date => { dates.push(date); return null; }), { date: '2026-11-09', report: null });
  assert.equal(dates.length, 8);
  assert.equal(dates.at(-1), '2026-11-02');
  const found = await findLatestBriefing('2026-11-09', async date => date === '2026-11-02' ? { main_message: 'news' } : null);
  assert.equal(found.date, '2026-11-02');
  await assert.rejects(findLatestBriefing('2026-11-09', async () => { throw new Error('offline'); }), /offline/);
});

test('Gemini and RSS sections normalize to titles and bullet items, ignoring malformed values', () => {
  assert.deepEqual(displaySections({
    interviews: [{ title: '台灣消息', summary: '摘要', source_ids: [1] }],
    ai: [{ title: '新模型' }, null, { title: 12 }, { title: ' ' }],
    finance: [{ title: '市場', summary: {}, curated: true }],
  }), [
    { key: 'interviews', title: '科技人物訪談', items: [{ title: '台灣消息', summary: '摘要' }] },
    { key: 'ai', title: 'AI 與科技', items: [{ title: '新模型', summary: '' }] },
    { key: 'finance', title: '財經焦點', items: [{ title: '市場', summary: '' }] },
  ]);
  for (const sections of [null, [], 'old report', { unknown: ['x'] }, { ai: {} }]) assert.equal(displaySections(sections), null);
  assert.deepEqual(displaySections({ interviews: [], ai: [], finance: [] }), []);
});

test('Discord fallback is plain text without bold or user/role mentions', () => {
  assert.equal(cleanMainMessage(' **每日情報** <@123> <@!456> <@&789>\n重點 '), '每日情報   \n重點');
  assert.equal(cleanMainMessage(null), '');
});

test('source links accept only absolute http/https URLs and use a hostname fallback', () => {
  assert.deepEqual(safeSources([
    { title: '官方', url: 'https://example.com/news' }, { url: 'http://example.org' },
    ...['javascript:alert(1)', 'data:text/html,bad', '//evil.test', '/relative', 'bad'].map(url => ({ url })), null,
  ]), [{ title: '官方', url: 'https://example.com/news' }, { title: 'example.org', url: 'http://example.org/' }]);
  assert.deepEqual(safeSources({}), []);
});
