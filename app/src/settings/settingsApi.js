async function requestSettings({ getToken, fetchImpl = fetch, notify }) {
  try {
    const token = await getToken();
    const response = await fetchImpl('/api/settings', {
      method: notify ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(notify ? { 'Content-Type': 'application/json' } : {}) },
      ...(notify ? { body: JSON.stringify({ notify }) } : {}),
    });
    if (response.status === 401 || response.status === 403) return { kind: 'auth' };
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', data: await response.json() };
  } catch (error) {
    console.error('通知設定請求失敗:', error);
    return { kind: 'error' };
  }
}

export const updateNotify = options => requestSettings(options);
export const getSettingsInfo = options => requestSettings(options);
