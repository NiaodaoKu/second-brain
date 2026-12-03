const COLLECTIONS = ['notes', 'reminders', 'note_categories', 'wiki_concepts'];
const BATCH_LIMIT = 400;
const SAMPLE_LIMIT = 5;

function validateUid(uid) {
  if (typeof uid !== 'string' || !uid || /[\s/]/.test(uid) || uid.length < 10 || uid.length > 128) {
    throw new Error('uid 格式不正確：需為 10–128 字元，不可含空白或斜線');
  }
}

async function migrateUserId(db, ownerUid, { apply = false } = {}) {
  validateUid(ownerUid);
  const summary = {};
  for (const name of COLLECTIONS) {
    const snapshot = await db.collection(name).get();
    const result = { total: snapshot.docs.length, missing: 0, updated: 0, other_owner: 0, sampleIds: [] };
    const targets = [];
    for (const doc of snapshot.docs) {
      const current = doc.data().user_id;
      if (typeof current === 'string' && current !== '') {
        if (current !== ownerUid) result.other_owner++;
        continue;
      }
      result.missing++;
      targets.push(doc);
      if (result.sampleIds.length < SAMPLE_LIMIT) result.sampleIds.push(doc.id);
    }
    if (apply) {
      for (let i = 0; i < targets.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        for (const doc of targets.slice(i, i + BATCH_LIMIT)) batch.update(doc.ref, { user_id: ownerUid });
        await batch.commit();
        result.updated += Math.min(BATCH_LIMIT, targets.length - i);
      }
    }
    summary[name] = result;
  }
  return summary;
}

function parseArgs(argv) {
  const args = { uid: '', apply: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uid') args.uid = argv[++i] || '';
    else if (argv[i] === '--apply') args.apply = true;
  }
  return args;
}

async function main() {
  const { uid, apply } = parseArgs(process.argv.slice(2));
  if (!uid) {
    console.error('用法：node scripts/migrate-user-id.js --uid <ownerUid> [--apply]');
    process.exit(1);
  }
  validateUid(uid);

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

  console.log(apply ? '模式：APPLY（會寫入資料）' : '模式：DRY RUN（試跑，不寫入）');
  console.log(`擁有者 uid：${uid}`);
  const summary = await migrateUserId(admin.firestore(), uid, { apply });
  for (const [name, r] of Object.entries(summary)) {
    console.log(`  ${name}: 共 ${r.total} 筆，缺 user_id ${r.missing} 筆，${apply ? '已更新' : '將更新'} ${apply ? r.updated : r.missing} 筆，其他擁有者 ${r.other_owner} 筆`);
    if (r.sampleIds.length) console.log(`    範例 ID：${r.sampleIds.join(', ')}`);
  }
  if (!apply) console.log('DRY RUN 結束，未寫入任何資料。確認後加上 --apply 執行。');
}

if (require.main === module) {
  main().catch(err => {
    console.error('❌ 遷移失敗：', err.message);
    process.exit(1);
  });
}

module.exports = { migrateUserId, validateUid, COLLECTIONS };
