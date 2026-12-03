const assert = require('node:assert/strict');
const { checkAndConsumeQuota, taipeiDateKey } = require('../core/quota');

function fakeDb() {
  const docs = new Map();
  return {
    docs,
    collection: () => ({ doc: id => ({ id }) }),
    runTransaction: async fn => fn({
      get: async ref => ({ exists: docs.has(ref.id), data: () => docs.get(ref.id) }),
      set: (ref, data) => docs.set(ref.id, { ...(docs.get(ref.id) || {}), ...data }),
    }),
  };
}

(async () => {
  const db = fakeDb();
  const now = new Date('2026-11-05T03:00:00Z');
  assert.deepEqual(await checkAndConsumeQuota({ db, uid: 'u', now, limit: 2 }), { allowed: true, used: 1, remaining: 1 });
  assert.deepEqual(await checkAndConsumeQuota({ db, uid: 'u', now, limit: 2 }), { allowed: true, used: 2, remaining: 0 });
  assert.deepEqual(db.docs.get('u_2026-11-05').count, 2);
  assert.equal(db.docs.get('u_2026-11-05').uid, 'u');
  assert.equal(db.docs.get('u_2026-11-05').date, '2026-11-05');
  const refused = await checkAndConsumeQuota({ db, uid: 'u', now, limit: 2 });
  assert.deepEqual(refused, { allowed: false, used: 2, remaining: 0, resetAt: '2026-11-05T16:00:00.000Z' });
  assert.equal(db.docs.get('u_2026-11-05').count, 2);

  assert.equal(taipeiDateKey(new Date('2026-11-05T15:59:59Z')), '2026-11-05');
  assert.equal(taipeiDateKey(new Date('2026-11-05T16:00:00Z')), '2026-11-06');
  const next = await checkAndConsumeQuota({ db, uid: 'u', now: new Date('2026-11-05T16:00:00Z'), limit: 2 });
  assert.equal(next.allowed, true);
  assert.equal(next.used, 1);
  assert.ok(db.docs.has('u_2026-11-06'));
  console.log('core quota tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
