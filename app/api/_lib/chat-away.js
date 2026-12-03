import { checkSession } from './session.js';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export function buildChatPayload(body, requestId) {
  const message = String(body.reply || body.note?.summary || body.reminder?.task || '新訊息已完成')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\n)\s*[-*+]\s+/g, '$1')
    .replace(/[*_~>#]/g, '').replace(/\s+/g, ' ').trim();
  return {
    title: 'Second Brain',
    body: Array.from(message).slice(0, 80).join(''),
    url: '/#core', tag: `chat-${requestId}`,
  };
}

export function shouldSendChatPush({ away, notify, privateKey, publicKey }) {
  return away === true && notify?.chat !== false && Boolean(privateKey && publicKey);
}

export async function handleChatAway({ authHeader, body }, deps) {
  const session = await checkSession(authHeader, deps);
  if (session.status !== 200) return session;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['requestId', 'back'].includes(key)) ||
      typeof body.requestId !== 'string' || !REQUEST_ID_PATTERN.test(body.requestId) ||
      (body.back !== undefined && typeof body.back !== 'boolean')) {
    return { status: 400, body: { error: 'invalid_request' } };
  }
  try {
    await deps.markChatAway(session.body.uid, body.requestId, body.back !== true);
    return { status: 200, body: { ok: true } };
  } catch (error) {
    console.error('儲存離開狀態失敗：', error);
    return { status: 503, body: { error: 'save_failed', retryable: true } };
  }
}
