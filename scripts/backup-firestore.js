/**
 * 備份 Firestore 到本機 JSON（計劃書 0.3）
 * 用法：node scripts/backup-firestore.js
 * 輸出：backups/<台北時間>/<collection>.json 與 manifest.json（backups/ 不進 git）
 */

const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = ['notes', 'reminders', 'note_categories', 'wiki_concepts', 'daily_news_reports'];

// Firestore 特殊型別轉成可還原的 JSON
function serializeValue(value) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value.toDate === 'function') return { __type: 'timestamp', value: value.toDate().toISOString() };
  if (typeof value.path === 'string' && typeof value.firestore === 'object') return { __type: 'reference', value: value.path };
  if (typeof value.latitude === 'number' && typeof value.longitude === 'number') {
    return { __type: 'geopoint', value: { latitude: value.latitude, longitude: value.longitude } };
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { __type: 'bytes', value: Buffer.from(value).toString('base64') };
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serializeValue(v)]));
  }
  return value;
}

function taipeiStamp(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}`;
}

async function backupCollections(db, { collections = COLLECTIONS, outRoot = 'backups', now = new Date() } = {}) {
  const outDir = path.join(outRoot, taipeiStamp(now));
  fs.mkdirSync(outDir, { recursive: true });

  const counts = {};
  for (const name of collections) {
    const snapshot = await db.collection(name).get();
    const docs = snapshot.docs.map(doc => ({ id: doc.id, data: serializeValue(doc.data()) }));
    fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(docs, null, 2));
    counts[name] = docs.length;
  }

  const manifest = { created_at: now.toISOString(), collections: counts };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { outDir, counts };
}

async function main() {
  require('dotenv').config();
  const missing = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'].filter(k => !process.env[k]);
  if (missing.length) throw new Error(`缺少環境變數 ${missing.join('、')}，請確認 repo 根目錄有 .env`);
  const admin = require('firebase-admin');
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId:   process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey:  process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });

  const { outDir, counts } = await backupCollections(admin.firestore());
  console.log(`✅ 備份完成：${outDir}`);
  for (const [name, count] of Object.entries(counts)) console.log(`  ${name}: ${count} 筆`);
}

if (require.main === module) {
  main().catch(err => {
    console.error('❌ 備份失敗：', err.message);
    process.exit(1);
  });
}

module.exports = { backupCollections, serializeValue, taipeiStamp, COLLECTIONS };
