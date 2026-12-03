export async function notifyChatAway({ requestId, back = false, getToken, fetchImpl = fetch }) {
  try {
    const token = await getToken();
    await fetchImpl('/api/chat-away', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, ...(back ? { back: true } : {}) }),
      keepalive: true,
    });
  } catch (error) {
    console.error('聊天離開狀態同步失敗:', error);
  }
}
