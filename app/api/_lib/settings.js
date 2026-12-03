import { checkSession } from './session.js';

const failure = error => ({ status: 503, body: { error, retryable: true } });

export async function handleSettings({ method, authHeader, body }, deps) {
  try {
    const session = await checkSession(authHeader, deps);
    if (session.status !== 200) return session;
    if (method === 'GET') {
      try {
        return { status: 200, body: { isOwner: await deps.isOwner(session.body.email) === true } };
      } catch (error) {
        console.error('讀取擁有者身分失敗:', error);
        return failure('settings_unavailable');
      }
    }
    if (method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
    const notify = body?.notify;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, 'notify') ||
        !notify || typeof notify !== 'object' || Array.isArray(notify) ||
        Object.keys(notify).length === 0 ||
        Object.entries(notify).some(([key, value]) => !['reminders', 'briefing', 'chat', 'solarTerms'].includes(key) || typeof value !== 'boolean')) {
      return { status: 400, body: { error: 'invalid_request' } };
    }
    try {
      await deps.saveNotify(session.body.uid, Object.fromEntries(Object.entries(notify)));
      return { status: 200, body: { ok: true } };
    } catch (error) {
      console.error('儲存通知設定失敗:', error);
      return failure('save_failed');
    }
  } catch (error) {
    console.error('處理通知設定失敗:', error);
    return { status: 500, body: { error: 'server_error' } };
  }
}
