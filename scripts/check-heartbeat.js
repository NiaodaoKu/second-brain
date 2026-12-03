function toDate(value) {
  const date = value?.toDate?.() ?? value;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}

function formatTaipei(date) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(date);
}

async function checkHeartbeat({ db, sendWebhook, now = () => new Date() }) {
  const heartbeatRef = db.collection('system').doc('heartbeat');
  const alertRef = db.collection('system').doc('heartbeat_alert');
  const heartbeat = await heartbeatRef.get();
  const alert = await alertRef.get();
  const data = heartbeat.exists ? heartbeat.data() : null;
  const lastSeen = toDate(data?.last_seen);
  const startedAt = toDate(data?.started_at);
  const checkedAt = now();
  const offline = !lastSeen || checkedAt.getTime() - lastSeen.getTime() > 10 * 60 * 1000;
  const notified = alert.exists && alert.data()?.notified === true;

  if (offline && !notified) {
    const lastSeenText = lastSeen ? formatTaipei(lastSeen) : '無紀錄';
    await sendWebhook(`⚠️ Second Brain Bot 離線。最後心跳：${lastSeenText}（台北時間）；檢查時間：${formatTaipei(checkedAt)}（台北時間）。`);
    await alertRef.set({ notified: true, alerted_at: checkedAt });
    return 'offline_alerted';
  }

  if (!offline && notified) {
    const startedAtText = startedAt ? formatTaipei(startedAt) : '無紀錄';
    await sendWebhook(`✅ Second Brain Bot 已恢復。啟動時間：${startedAtText}（台北時間）。`);
    await alertRef.delete();
    return 'recovered';
  }

  return offline ? 'offline_already_alerted' : 'healthy';
}

async function main() {
  require('dotenv').config();
  const required = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'DISCORD_ALERT_WEBHOOK_URL'];
  const missing = required.filter(name => !process.env[name]);
  if (missing.length) throw new Error(`缺少環境變數：${missing.join('、')}`);

  const admin = require('firebase-admin');
  const app = admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
    }),
  });

  try {
    await checkHeartbeat({
      db: admin.firestore(),
      sendWebhook: async content => {
        let response;
        try {
          response = await fetch(process.env.DISCORD_ALERT_WEBHOOK_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content }),
          });
        } catch {
          throw new Error('Discord Webhook 請求失敗');
        }
        if (!response.ok) throw new Error(`Discord Webhook 回應 ${response.status}`);
      },
    });
  } finally {
    await app.delete();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('[Heartbeat] 檢查失敗:', error);
    process.exitCode = 1;
  });
}

module.exports = { checkHeartbeat, formatTaipei };
