const MAX_HISTORY = 6;

export function attachmentPreview(attachment) {
  if (!attachment) return null;
  return attachment.kind === 'image'
    ? { kind: 'image', thumb: attachment.thumb }
    : { kind: attachment.kind, name: attachment.name };
}

export function messageForStorage(msg) {
  if (!msg.req?.attachment) return msg;
  return { ...msg, req: { ...msg.req, attachment: { ...attachmentPreview(msg.req.attachment), stripped: true } } };
}

export function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

export async function sendChat({ text, mode, history, attachment, requestId, onProgress, getToken, fetchImpl = fetch }) {
  const body = { text };
  if (onProgress) body.stream = true;
  if (attachment) body.attachment = attachment;
  if (requestId) body.requestId = requestId;
  if (mode) body.mode = mode;
  if (history?.length) body.history = history.slice(-MAX_HISTORY).map(h => ({ role: h.role, content: h.content }));

  let res;
  try {
    const token = await getToken();
    res = await fetchImpl('/api/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { kind: 'error', retryable: true, error: 'network_error' };
  }

  const contentType = res.headers?.get?.('content-type') || '';
  if (contentType.includes('application/x-ndjson') && res.body?.getReader) {
    let final;
    try { final = await readStream(res.body, onProgress); } catch { final = null; }
    if (!final) return { kind: 'error', retryable: true, error: 'network_error' };
    return mapResponse(final.status, final.body);
  }

  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return mapResponse(res.status, data);
}

async function readStream(stream, onProgress) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let final = null;
  const handleLine = line => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === 'progress') { try { onProgress?.(event); } catch {} }
    else if (event.type === 'final') final = { status: event.status, body: event.body };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  buffer += decoder.decode();
  handleLine(buffer);
  return final;
}

function mapResponse(status, data) {
  const ok = status >= 200 && status < 300;
  if (status === 401 || status === 403) return { kind: 'auth' };
  if (status === 429) return { kind: 'quota_exceeded', resetAt: data?.resetAt };
  if (status === 400) return { kind: 'error', retryable: false, error: data?.error || 'invalid_request' };
  if (!ok) return { kind: 'error', retryable: true, error: data?.error || 'server_error' };
  switch (data?.type) {
    case 'note_saved': return { kind: 'note_saved', note: data.note, quota: data.quota };
    case 'reminder_set': return { kind: 'reminder_set', reminder: data.reminder, quota: data.quota };
    case 'reminder_unparsable': return { kind: 'reminder_unparsable', quota: data.quota };
    case 'reminder_recurring_unsupported': return { kind: 'reminder_recurring_unsupported', quota: data.quota };
    case 'calendar_draft': return { kind: 'calendar_draft', draft: data.draft, quota: data.quota };
    case 'calendar_unparsable': return { kind: 'calendar_unparsable', quota: data.quota };
    case 'answer': return { kind: 'answer', found: data.found, reply: data.reply, quota: data.quota };
    case 'clarify': return { kind: 'clarify', reason: data.reason, quota: data.quota };
    default: return { kind: 'error', retryable: true, error: 'bad_response' };
  }
}
