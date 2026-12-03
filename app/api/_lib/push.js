import { checkSession } from './session.js';
import pushCore from '../../../core/push.js';

const { isAllowedPushEndpoint } = pushCore;
const failure = (error) => ({ status: 503, body: { error, retryable: true } });
const invalid = () => ({ status: 400, body: { error: 'invalid_request' } });
const validKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

export async function handlePush({ method, authHeader, body }, deps) {
  const session = await checkSession(authHeader, deps);
  if (session.status !== 200) return session;
  if (method === 'GET') {
    const publicKey = deps.publicKey();
    return publicKey ? { status: 200, body: { publicKey } } : failure('push_unconfigured');
  }
  if (method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };

  const sub = body?.subscription;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      !sub || typeof sub !== 'object' || Array.isArray(sub) ||
      !isAllowedPushEndpoint(sub.endpoint) ||
      !sub.keys || typeof sub.keys !== 'object' || Array.isArray(sub.keys) ||
      !validKey(sub.keys.p256dh) || !validKey(sub.keys.auth)) return invalid();

  try {
    await deps.saveSubscription(session.body.uid, {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
    return { status: 200, body: { ok: true } };
  } catch (error) {
    console.error('儲存推播訂閱失敗:', error);
    return failure('save_failed');
  }
}
