export function urlBase64ToUint8Array(base64url) {
  const padded = base64url + '='.repeat((4 - base64url.length % 4) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

export function pushSupport() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) ||
      typeof PushManager === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

async function responseError(response, fallback) {
  try {
    const body = await response.json();
    return { kind: 'error', error: typeof body?.error === 'string' && body.error ? body.error : fallback };
  } catch {
    return { kind: 'error', error: fallback };
  }
}

async function registerPush({ getToken, fetchImpl }) {
  try {
    const token = await getToken();
    const headers = { Authorization: `Bearer ${token}` };
    const keyResponse = await fetchImpl('/api/push', { method: 'GET', headers });
    if (keyResponse.status === 401 || keyResponse.status === 403) return { kind: 'auth' };
    if (!keyResponse.ok) return await responseError(keyResponse, 'public_key_failed');
    const { publicKey } = await keyResponse.json();
    const registration = await navigator.serviceWorker.ready;
    let subscription;
    try {
      subscription = await registration.pushManager.getSubscription() ||
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    } catch {
      return { kind: 'error', error: 'subscribe_failed' };
    }
    const saveResponse = await fetchImpl('/api/push', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
    if (saveResponse.status === 401 || saveResponse.status === 403) return { kind: 'auth' };
    if (!saveResponse.ok) return await responseError(saveResponse, 'save_failed');
    return { kind: 'ok' };
  } catch (error) {
    return { kind: 'error', error: 'network_error' };
  }
}

export async function enablePush({ getToken, fetchImpl = fetch }) {
  if (pushSupport() === 'unsupported') return { kind: 'error', error: 'unsupported' };
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { kind: 'denied' };
    return await registerPush({ getToken, fetchImpl });
  } catch (error) {
    return { kind: 'error', error: 'permission_failed' };
  }
}

export async function syncPush({ getToken, fetchImpl = fetch }) {
  if (pushSupport() !== 'granted') return;
  try {
    const result = await registerPush({ getToken, fetchImpl });
    if (result.kind !== 'ok') console.error('同步推播訂閱失敗:', result.error || result.kind);
    return result;
  } catch (error) {
    console.error('同步推播訂閱失敗:', error);
    return { kind: 'error', error: 'network_error' };
  }
}
