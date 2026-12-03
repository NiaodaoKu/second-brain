function startHeartbeat({ db = require('./db').getDb(), now = () => new Date(), intervalMs = 60000, setIntervalFn = setInterval } = {}) {
  const startedAt = now();

  async function writeBoot() {
    try {
      await db.collection('bot_boots').add({ started_at: startedAt });
    } catch (error) {
      console.error('[Heartbeat] 啟動紀錄寫入失敗:', error);
    }
  }

  async function writeHeartbeat(initial) {
    try {
      const data = { last_seen: initial ? startedAt : now() };
      if (initial) data.started_at = startedAt;
      await db.collection('system').doc('heartbeat').set(data, { merge: true });
    } catch (error) {
      console.error('[Heartbeat] 心跳寫入失敗:', error);
    }
  }

  void writeBoot();
  void writeHeartbeat(true);
  return setIntervalFn(() => { void writeHeartbeat(false); }, intervalMs);
}

module.exports = { startHeartbeat };
