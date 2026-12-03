export function notificationPreferences(notify) {
  return { reminders: notify?.reminders !== false, briefing: notify?.briefing !== false, chat: notify?.chat !== false, solarTerms: notify?.solarTerms === true };
}

export function heartbeatIsStale(lastSeen, now = Date.now()) {
  const timestamp = typeof lastSeen?.toMillis === 'function' ? lastSeen.toMillis()
    : lastSeen instanceof Date ? lastSeen.getTime()
    : typeof lastSeen === 'string' ? Date.parse(lastSeen) : NaN;
  return !Number.isFinite(timestamp) || now - timestamp > 5 * 60 * 1000;
}
