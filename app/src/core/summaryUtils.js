import { formatReminderTime, groupReminders, reminderState } from '../todo/todoUtils.js';
import { taipeiDate, shortDate } from '../briefing/briefingUtils.js';

function millis(timestamp) {
  if (typeof timestamp?.toMillis === 'function') return timestamp.toMillis();
  return timestamp instanceof Date ? timestamp.getTime() : typeof timestamp === 'number' ? timestamp : NaN;
}

export function reminderSummary(reminders, now = Date.now()) {
  const today = taipeiDate(new Date(now));
  const items = groupReminders(reminders, now).today.filter(item => {
    const at = millis(item.scheduled_at);
    return reminderState(item, now) !== 'sent' && at > now && taipeiDate(new Date(at)) === today;
  });
  return {
    count: items.length,
    empty: items.length === 0,
    text: items.length ? `今天 ${items.length} 筆 · ${formatReminderTime(items[0].scheduled_at, now)} ${items[0].content}` : '今天沒有提醒',
    remaining: Math.max(0, items.length - 1),
  };
}

export function marketSummary(result, today) {
  const date = result?.date || today;
  const alert = result?.report?.market_alert;
  const prefix = date !== today && result?.report ? `${shortDate(date)} · ` : '';
  const percent = typeof alert?.move_percent === 'number' && Number.isFinite(alert.move_percent)
    ? ` ${alert.move_percent > 0 ? '+' : ''}${alert.move_percent}%` : '';
  return { empty: !(typeof alert?.title === 'string' && alert.title), text: `${prefix}${typeof alert?.title === 'string' && alert.title ? alert.title + percent : '今天沒有盤勢提醒'}`, date };
}

export function emailSummary(reports, today) {
  const items = reports.filter(report => {
    const at = millis(report.last_reported_at);
    return Number.isFinite(at) && taipeiDate(new Date(at)) === today;
  }).sort((a, b) => millis(b.last_reported_at) - millis(a.last_reported_at));
  const count = items.length;
  return {
    count,
    text: count ? `${count === 100 ? '至少 ' : ''}${count} 封已播報 · ${items[0].subject || '無主旨'}` : '今天沒有播報紀錄',
    remaining: Math.max(0, count - 1),
  };
}

export async function loadOwnerEmails({ getOwnerInfo, readEmails }) {
  let isOwner = false;
  try {
    const result = await getOwnerInfo();
    if (result.kind !== 'ok') throw new Error('擁有者身分讀取失敗');
    isOwner = result.data?.isOwner === true;
    return { isOwner, status: 'ready', reports: isOwner ? await readEmails() : [] };
  } catch (error) {
    console.error('讀取信件摘要失敗:', error);
    return { isOwner, status: 'error', reports: [] };
  }
}
