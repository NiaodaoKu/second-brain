const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', weekday: 'short',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

export function formatTaipeiTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return timeFormat.format(d);
}

export const MODE_LABELS = { SAVE_NOTE: '存成筆記', REMINDER: '設成提醒', QUERY_BRAIN: '從大腦找' };

export const RECURRING_UNSUPPORTED_TEXT = '目前不支援重複提醒。想收節氣通知，可以到 設定 → 通知 開啟「節氣提醒」。';

export function historyText(result) {
  switch (result.kind) {
    case 'note_saved': return `已存進大腦：${result.note?.summary || ''}`;
    case 'reminder_set': return `已設定提醒：${result.reminder?.task || ''}`;
    case 'reminder_recurring_unsupported': return RECURRING_UNSUPPORTED_TEXT;
    case 'answer': return result.reply || '';
    default: return '';
  }
}
