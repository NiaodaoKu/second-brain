async function request(method, body, { getToken, fetchImpl = fetch }) {
  let res;
  try {
    const token = await getToken();
    res = await fetchImpl('/api/reminders', {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: 'error', retryable: true, error: 'network_error' };
  }

  let data = null;
  try { data = await res.json(); } catch { data = null; }

  if (res.status === 401 || res.status === 403) return { kind: 'auth' };
  if (res.status === 404) return { kind: 'not_found' };
  if (res.status === 400) return { kind: 'error', retryable: false, error: data?.error || 'invalid_request' };
  if (!res.ok) return { kind: 'error', retryable: true, error: data?.error || 'server_error' };
  return { kind: 'ok', data };
}

export async function completeReminder({ id, ...deps }) {
  const result = await request('DELETE', { id }, deps);
  return result.kind === 'ok' ? { kind: 'ok', deleted: result.data?.deleted } : result;
}

export async function snoozeReminder({ id, ...deps }) {
  const result = await request('PATCH', { id, action: 'snooze' }, deps);
  return result.kind === 'ok' ? { kind: 'ok', reminder: result.data?.reminder } : result;
}
