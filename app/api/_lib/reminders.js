import { checkSession } from './session.js';

const MAX_ID = 200;
const SNOOZE_MS = 60 * 60 * 1000;

const failure = (status, error) => ({ status, body: { error, retryable: true } });
const invalid = () => ({ status: 400, body: { error: 'invalid_request' } });

function parseId(body) {
  const { id } = body;
  if (typeof id !== 'string' || !id || id.length > MAX_ID || id.includes('/')) return null;
  return id;
}

export async function handleReminders({ method, authHeader, body }, deps) {
  const session = await checkSession(authHeader, deps);
  if (session.status !== 200) return session;
  const { uid } = session.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const id = parseId(body);
  if (!id) return invalid();
  if (method === 'PATCH') {
    if (body.action !== 'snooze') return invalid();
  } else if (method !== 'DELETE') {
    return { status: 405, body: { error: 'method_not_allowed' } };
  }

  let reminder;
  try {
    reminder = await deps.getReminder(id);
  } catch (err) {
    console.error('讀取提醒失敗：', err);
    return failure(503, 'read_failed');
  }
  if (!reminder || reminder.user_id !== uid) return { status: 404, body: { error: 'not_found' } };

  try {
    if (method === 'PATCH') {
      const nowMs = deps.now().getTime();
      const scheduledMs = reminder.scheduled_at.toMillis();
      const scheduledAt = new Date(Math.max(scheduledMs, nowMs) + SNOOZE_MS);
      await deps.updateReminder(id, { scheduledAt });
      return { status: 200, body: { reminder: { id, task: reminder.content, scheduledAt: scheduledAt.toISOString(), status: 'pending' } } };
    }
    await deps.deleteReminder(id);
    return { status: 200, body: { deleted: id } };
  } catch (err) {
    console.error('寫入提醒失敗：', err);
    return failure(503, 'save_failed');
  }
}
