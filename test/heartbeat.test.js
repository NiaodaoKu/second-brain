const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startHeartbeat } = require('../heartbeat');
const { checkHeartbeat, formatTaipei } = require('../scripts/check-heartbeat');

const checkedAt = new Date('2026-11-05T03:00:00.000Z');
const minutesAgo = minutes => new Date(checkedAt.getTime() - minutes * 60000);
const flush = () => new Promise(resolve => setImmediate(resolve));

function monitor({ lastSeen = minutesAgo(5), startedAt = minutesAgo(60), notified = false } = {}) {
  const state = {
    heartbeat: lastSeen === null ? null : { last_seen: lastSeen, started_at: startedAt },
    alert: notified ? { notified: true } : null,
    messages: [],
    writes: [],
  };
  const db = {
    collection(name) {
      assert.equal(name, 'system');
      return {
        doc(id) {
          assert.ok(['heartbeat', 'heartbeat_alert'].includes(id));
          const key = id === 'heartbeat' ? 'heartbeat' : 'alert';
          return {
            get: async () => ({ exists: state[key] !== null, data: () => state[key] }),
            set: async data => { state[key] = data; state.writes.push(['set', id]); },
            delete: async () => { state[key] = null; state.writes.push(['delete', id]); },
          };
        },
      };
    },
  };
  const sendWebhook = async message => { state.messages.push(message); };
  const check = () => checkHeartbeat({ db, sendWebhook, now: () => checkedAt });
  return { state, db, sendWebhook, check };
}

test('啟動時記錄 boot 與心跳，每分鐘只更新 last_seen', async () => {
  const writes = [];
  const db = {
    collection(name) {
      return name === 'bot_boots'
        ? { add: async data => { writes.push(['boot', data]); } }
        : { doc: id => {
          assert.equal(id, 'heartbeat');
          return { set: async (data, options) => { writes.push(['heartbeat', data, options]); } };
        } };
    },
  };
  let tick;
  let interval;
  let current = checkedAt;
  const handle = startHeartbeat({ db, now: () => current, setIntervalFn: (callback, ms) => {
    tick = callback;
    interval = ms;
    return 'timer';
  } });
  await flush();
  assert.equal(handle, 'timer');
  assert.equal(interval, 60000);
  assert.deepEqual(writes, [
    ['boot', { started_at: checkedAt }],
    ['heartbeat', { last_seen: checkedAt, started_at: checkedAt }, { merge: true }],
  ]);
  current = new Date(checkedAt.getTime() + 60000);
  tick();
  await flush();
  assert.deepEqual(writes[2], ['heartbeat', { last_seen: current }, { merge: true }]);
});

test('寫入失敗只記錄錯誤，不中斷計時或產生未處理 rejection', async () => {
  const errors = [];
  const originalError = console.error;
  const unhandled = [];
  const onUnhandled = error => unhandled.push(error);
  process.on('unhandledRejection', onUnhandled);
  console.error = (...args) => errors.push(args);
  try {
    let tick;
    const db = { collection: name => name === 'bot_boots'
      ? { add: async () => { throw new Error('boot offline'); } }
      : { doc: () => ({ set: async () => { throw new Error('heartbeat offline'); } }) } };
    startHeartbeat({ db, setIntervalFn: callback => { tick = callback; } });
    await flush();
    tick();
    await flush();
    assert.equal(errors.length, 3);
    assert.equal(unhandled.length, 0);
  } finally {
    console.error = originalError;
    process.off('unhandledRejection', onUnhandled);
  }
});

test('五分鐘前的心跳不通知', async () => {
  const { state, check } = monitor();
  assert.equal(await check(), 'healthy');
  assert.deepEqual(state.messages, []);
  assert.deepEqual(state.writes, []);
});

test('十五分鐘前的心跳只通知一次，且顯示台北時間', async () => {
  const { state, check } = monitor({ lastSeen: minutesAgo(15) });
  assert.equal(await check(), 'offline_alerted');
  assert.equal(state.messages.length, 1);
  assert.match(state.messages[0], /離線/);
  assert.ok(state.messages[0].includes(formatTaipei(minutesAgo(15))));
  assert.ok(state.messages[0].includes('台北時間'));
  assert.deepEqual(state.writes, [['set', 'heartbeat_alert']]);
  assert.equal(await check(), 'offline_already_alerted');
  assert.equal(state.messages.length, 1);
  assert.deepEqual(state.writes, [['set', 'heartbeat_alert']]);
});

test('沒有心跳文件時也只通知一次', async () => {
  const { state, check } = monitor({ lastSeen: null });
  assert.equal(await check(), 'offline_alerted');
  assert.match(state.messages[0], /最後心跳：無紀錄/);
  assert.equal(await check(), 'offline_already_alerted');
  assert.equal(state.messages.length, 1);
});

test('心跳恢復後通知並清除警報狀態', async () => {
  const { state, check } = monitor({ notified: true, startedAt: minutesAgo(60) });
  assert.equal(await check(), 'recovered');
  assert.equal(state.messages.length, 1);
  assert.match(state.messages[0], /已恢復/);
  assert.ok(state.messages[0].includes(formatTaipei(minutesAgo(60))));
  assert.deepEqual(state.writes, [['delete', 'heartbeat_alert']]);
  assert.equal(state.alert, null);
  assert.equal(await check(), 'healthy');
  assert.equal(state.messages.length, 1);
});

test('Webhook 失敗不標記離線，恢復通知失敗也保留原狀態', async () => {
  const offline = monitor({ lastSeen: minutesAgo(15) });
  await assert.rejects(checkHeartbeat({ db: offline.db, now: () => checkedAt,
    sendWebhook: async () => { throw new Error('webhook failed'); },
  }), /webhook failed/);
  assert.equal(offline.state.alert, null);
  assert.deepEqual(offline.state.writes, []);

  const recovered = monitor({ notified: true });
  await assert.rejects(checkHeartbeat({ db: recovered.db, now: () => checkedAt,
    sendWebhook: async () => { throw new Error('webhook failed'); },
  }), /webhook failed/);
  assert.deepEqual(recovered.state.alert, { notified: true });
  assert.deepEqual(recovered.state.writes, []);
});
