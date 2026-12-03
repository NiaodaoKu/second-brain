export async function addCalendarEvent({ requestId, event }, { getToken, fetchImpl = fetch }) {
  try {
    const response = await fetchImpl('/api/calendar', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', requestId, event }),
    });
    if (response.status === 401 || response.status === 403) return { kind: 'auth' };
    if (response.status === 400) return { kind: 'invalid' };
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', data: await response.json() };
  } catch (error) {
    console.error('新增行事曆事件失敗：', error);
    return { kind: 'error' };
  }
}

export async function requestCalendar(action, { getToken, fetchImpl = fetch }) {
  try {
    const response = await fetchImpl('/api/calendar', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (response.status === 401 || response.status === 403) return { kind: 'auth' };
    if (response.status === 503) {
      const data = await response.json();
      return { kind: data.error === 'calendar_unconfigured' ? 'unconfigured' : 'error' };
    }
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', data: await response.json() };
  } catch {
    return { kind: 'error' };
  }
}
