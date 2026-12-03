const TZ = 'Asia/Taipei';

const toMillis = ts => {
  if (ts && typeof ts.toMillis === 'function') return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  return typeof ts === 'number' ? ts : null;
};

const dayKey = ms => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

const parts = (opts, ms) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', ...opts }).format(ms);

export function reminderState(r, now = Date.now()) {
  if (r.status === 'sent') return 'sent';
  const ms = toMillis(r.scheduled_at);
  return ms !== null && ms <= now ? 'overdue' : 'pending';
}

export function groupReminders(reminders, now = Date.now()) {
  const sorted = reminders
    .map(r => ({ r, ms: toMillis(r.scheduled_at) }))
    .filter(x => x.ms !== null)
    .sort((a, b) => a.ms - b.ms);
  const today = dayKey(now);
  const result = { today: [], later: [] };
  for (const { r, ms } of sorted) (dayKey(ms) <= today ? result.today : result.later).push(r);
  return result;
}

export function formatReminderTime(ts, now = Date.now()) {
  const ms = toMillis(ts);
  if (ms === null) return '';
  const time = parts({ hour: '2-digit', minute: '2-digit' }, ms);
  if (dayKey(ms) === dayKey(now)) return time;
  const month = Number(parts({ month: 'numeric' }, ms));
  const day = Number(parts({ day: 'numeric' }, ms));
  return `${month}/${day} ${time}`;
}
