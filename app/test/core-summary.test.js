import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reminderSummary, marketSummary, emailSummary, loadOwnerEmails } from '../src/core/summaryUtils.js';
import { findLatestBriefing } from '../src/briefing/briefingUtils.js';

const now = Date.parse('2026-11-09T02:00:00Z');
const timestamp = iso => ({ toMillis: () => Date.parse(iso) });

test('remaining reminders are today, unsent, in future, sorted with the nearest first', () => {
  const reminders = [
    { content: '下午', scheduled_at: timestamp('2026-11-09T08:00:00Z') },
    { content: '最近', scheduled_at: timestamp('2026-11-09T03:00:00Z') },
    { content: '過期', scheduled_at: timestamp('2026-11-09T01:00:00Z') },
    { content: '已送', status: 'sent', scheduled_at: timestamp('2026-11-09T04:00:00Z') },
    { content: '明天', scheduled_at: timestamp('2026-11-09T16:00:00Z') },
    { content: '沒有時間' },
  ];
  assert.deepEqual(reminderSummary(reminders, now), { count: 2, empty: false, text: '今天 2 筆 · 11:00 最近', remaining: 1 });
  assert.equal(reminderSummary([], now).text, '今天沒有提醒');
  assert.equal(reminderSummary([], now).empty, true);
  assert.equal(reminderSummary([{ content: '邊界', scheduled_at: now }], now).count, 0);
});

test('Taipei midnight boundary and today final minute are respected', () => {
  const midnight = Date.parse('2026-12-31T16:00:00Z');
  const result = reminderSummary([
    { content: '明年', scheduled_at: new Date('2027-01-01T15:59:00Z') },
    { content: '後天', scheduled_at: new Date('2027-01-01T16:00:00Z') },
  ], midnight);
  assert.equal(result.count, 1);
  assert.match(result.text, /23:59 明年/);
});

test('P5-A1 missing today report uses yesterday and labels its date with stored move percent', async () => {
  const dates = [];
  const result = await findLatestBriefing('2026-11-09', async date => {
    dates.push(date);
    return date === '2026-11-08' ? { market_alert: { title: '市場波動', move_percent: -2.5 } } : null;
  });
  assert.deepEqual(dates, ['2026-11-09', '2026-11-08']);
  assert.deepEqual(marketSummary(result, '2026-11-09'), { empty: false, text: '11/8 · 市場波動 -2.5%', date: '2026-11-08' });
  assert.equal(marketSummary({ date: '2026-11-09', report: { market_alert: { title: '上漲', move_percent: 2 } } }, '2026-11-09').text, '上漲 +2%');
  assert.equal(marketSummary({ report: { market_alert: { title: '事件', move_percent: null } } }, '2026-11-09').text, '事件');
  assert.equal(marketSummary(null, '2026-11-09').text, '今天沒有盤勢提醒');
  assert.equal(marketSummary(null, '2026-11-09').empty, true);
});

test('email counts mean reported today, with newest report subject, not an invented action count', () => {
  const result = emailSummary([
    { subject: '較早', last_reported_at: timestamp('2026-11-08T17:00:00Z') },
    { subject: '最新', last_reported_at: timestamp('2026-11-09T02:00:00Z') },
    { subject: '昨天', last_reported_at: timestamp('2026-11-08T15:59:59Z') },
    { subject: '未知時間' },
  ], '2026-11-09');
  assert.deepEqual(result, { count: 2, text: '2 封已播報 · 最新', remaining: 1 });
  assert.equal(emailSummary([], '2026-11-09').count, 0);
});

test('P5-A1 non-owner omits email data and never invokes the email reader', async () => {
  let reads = 0;
  const result = await loadOwnerEmails({ getOwnerInfo: async () => ({ kind: 'ok', data: { isOwner: false } }), readEmails: async () => { reads++; throw new Error('must not run'); } });
  assert.deepEqual(result, { isOwner: false, status: 'ready', reports: [] });
  assert.equal(reads, 0);
  const owner = await loadOwnerEmails({ getOwnerInfo: async () => ({ kind: 'ok', data: { isOwner: true } }), readEmails: async () => { reads++; return [{ subject: 'test' }]; } });
  assert.equal(owner.isOwner, true);
  assert.equal(reads, 1);
  assert.equal(owner.reports.length, 1);
});

test('email failure is isolated, and owner lookup failure never reads email', async t => {
  t.mock.method(console, 'error', () => {});
  const failed = await loadOwnerEmails({ getOwnerInfo: async () => ({ kind: 'ok', data: { isOwner: true } }), readEmails: async () => { throw new Error('offline'); } });
  assert.deepEqual(failed, { isOwner: true, status: 'error', reports: [] });
  const unknown = await loadOwnerEmails({ getOwnerInfo: async () => ({ kind: 'error' }), readEmails: async () => { assert.fail('private read'); } });
  assert.equal(unknown.isOwner, false);
});
