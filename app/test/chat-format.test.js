import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { historyText, RECURRING_UNSUPPORTED_TEXT } from '../src/chat/format.js';

test('recurring reminder result shows the unsupported message pointing to the solar term setting', () => {
  assert.equal(RECURRING_UNSUPPORTED_TEXT, '目前不支援重複提醒。想收節氣通知，可以到 設定 → 通知 開啟「節氣提醒」。');
  assert.equal(historyText({ kind: 'reminder_recurring_unsupported' }), RECURRING_UNSUPPORTED_TEXT);
  assert.equal(historyText({ kind: 'reminder_set', reminder: { task: '喝水' } }), '已設定提醒：喝水');
  const source = readFileSync(new URL('../src/chat/ChatMessage.jsx', import.meta.url), 'utf8');
  assert.match(source, /r\.kind === 'reminder_recurring_unsupported'[\s\S]*?<div className="bubble-bot"><p>\{RECURRING_UNSUPPORTED_TEXT\}<\/p><\/div>/);
});
