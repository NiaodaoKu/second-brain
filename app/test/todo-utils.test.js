import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReminderTime, groupReminders, reminderState } from '../src/todo/todoUtils.js';

const ts = iso => ({ toMillis: () => Date.parse(iso) });
const NOW = Date.parse('2026-11-09T10:00:00+08:00');

test('reminderState distinguishes sent, overdue and pending', () => {
  assert.equal(reminderState({ status: 'sent', scheduled_at: ts('2026-11-09T09:00:00+08:00') }, NOW), 'sent');
  assert.equal(reminderState({ status: 'pending', scheduled_at: ts('2026-11-09T09:00:00+08:00') }, NOW), 'overdue');
  assert.equal(reminderState({ scheduled_at: ts('2026-11-09T09:00:00+08:00') }, NOW), 'overdue');
  assert.equal(reminderState({ status: 'pending', scheduled_at: ts('2026-11-09T11:00:00+08:00') }, NOW), 'pending');
  assert.equal(reminderState({ scheduled_at: ts('2026-11-09T11:00:00+08:00') }, NOW), 'pending');
});

test('groupReminders splits by Taipei day and sorts ascending', () => {
  const a = { id: 'a', scheduled_at: ts('2026-11-09T18:00:00+08:00') };
  const b = { id: 'b', scheduled_at: ts('2026-11-09T01:00:00+08:00'), status: 'sent' };
  const c = { id: 'c', scheduled_at: ts('2026-11-10T00:30:00+08:00') };
  const d = { id: 'd', scheduled_at: ts('2026-11-12T08:00:00+08:00') };
  const { today, later } = groupReminders([d, a, c, b], NOW);
  assert.deepEqual(today.map(r => r.id), ['b', 'a']);
  assert.deepEqual(later.map(r => r.id), ['c', 'd']);
});

test('groupReminders uses Taipei day, not UTC day', () => {
  const lateNow = Date.parse('2026-11-09T23:30:00+08:00');
  const sameDay = { id: 'x', scheduled_at: ts('2026-11-09T23:50:00+08:00') };
  const nextDay = { id: 'y', scheduled_at: ts('2026-11-10T00:10:00+08:00') };
  const { today, later } = groupReminders([nextDay, sameDay], lateNow);
  assert.deepEqual(today.map(r => r.id), ['x']);
  assert.deepEqual(later.map(r => r.id), ['y']);
});

test('formatReminderTime shows HH:mm today and M/D HH:mm otherwise', () => {
  assert.equal(formatReminderTime(ts('2026-11-09T09:05:00+08:00'), NOW), '09:05');
  assert.equal(formatReminderTime(ts('2026-11-09T00:00:00+08:00'), NOW), '00:00');
  assert.equal(formatReminderTime(ts('2026-11-10T14:30:00+08:00'), NOW), '11/10 14:30');
  assert.equal(formatReminderTime(ts('2026-12-01T08:00:00+08:00'), NOW), '12/1 08:00');
  assert.equal(formatReminderTime(null, NOW), '');
});
