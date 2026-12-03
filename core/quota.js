const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

function taipeiDateKey(date = new Date()) {
  return new Date(date.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

function nextTaipeiMidnightIso(date = new Date()) {
  const key = taipeiDateKey(date);
  return new Date(Date.parse(`${key}T00:00:00Z`) + 24 * 60 * 60 * 1000 - TAIPEI_OFFSET_MS).toISOString();
}

async function checkAndConsumeQuota({ db, uid, now = new Date(), limit }) {
  const date = taipeiDateKey(now);
  const ref = db.collection('usage').doc(`${uid}_${date}`);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const used = snap.exists ? Number(snap.data().count) || 0 : 0;
    if (used >= limit) {
      return { allowed: false, used, remaining: 0, resetAt: nextTaipeiMidnightIso(now) };
    }
    tx.set(ref, { uid, date, count: used + 1, updated_at: now }, { merge: true });
    return { allowed: true, used: used + 1, remaining: limit - used - 1 };
  });
}

module.exports = { checkAndConsumeQuota, taipeiDateKey };
