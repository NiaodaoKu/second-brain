const fs = require('node:fs');
const path = require('node:path');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log('skip: emulator not running');
  process.exit(0);
}

const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');

const PROJECT_ID = 'demo-second-brain';
const [HOST, PORT] = process.env.FIRESTORE_EMULATOR_HOST.split(':');

function token(email, overrides = {}) {
  return {
    email,
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
}

async function main() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: HOST,
      port: Number(PORT),
      rules: fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8'),
    },
  });

  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc('allowed_users/a@x.com').set({ role: 'owner' });
    await db.doc('allowed_users/b@x.com').set({ role: 'member' });
    for (const [col, id] of [['notes', 'n'], ['reminders', 'r'], ['note_images', 'i']]) {
      await db.doc(`${col}/${id}a`).set({ user_id: 'ua', text: 'a' });
      await db.doc(`${col}/${id}b`).set({ user_id: 'ub', text: 'b' });
    }
    await db.doc('users/ua').set({ name: 'A' });
    await db.doc('users/ub').set({ name: 'B' });
    await db.doc('usage/ua_2026-11-05').set({ count: 1 });
    await db.doc('daily_news_reports/2026-11-05').set({ x: 1 });
    await db.doc('daily_email_reports/e1').set({ x: 1 });
    await db.doc('system/heartbeat').set({ at: 1 });
    await db.doc('system/heartbeat_alert').set({ at: 1 });
    await db.doc('google_tokens/t').set({ x: 1 });
    await db.doc('bot_boots/b').set({ x: 1 });
    await db.doc('wiki_concepts/w').set({ x: 1 });
  });

  const A = env.authenticatedContext('ua', token('a@x.com')).firestore();
  const B = env.authenticatedContext('ub', token('b@x.com')).firestore();
  const C = env.authenticatedContext('uc', token('c@x.com')).firestore();
  const pw = env.authenticatedContext('ua', token('a@x.com', { firebase: { sign_in_provider: 'password' } })).firestore();
  const unverified = env.authenticatedContext('ua', token('a@x.com', { email_verified: false })).firestore();
  const upper = env.authenticatedContext('ua', token('A@X.COM')).firestore();
  const anon = env.unauthenticatedContext().firestore();

  const results = [];
  async function t(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (e) {
      results.push({ name, ok: false, err: e.message.split('\n')[0] });
    }
  }

  for (const col of ['notes', 'reminders', 'note_images']) {
    const k = col === 'notes' ? 'n' : col === 'reminders' ? 'r' : 'i';
    await t(`A reads own ${col}`, () => assertSucceeds(A.doc(`${col}/${k}a`).get()));
    await t(`A cannot read B's ${col}`, () => assertFails(A.doc(`${col}/${k}b`).get()));
    await t(`B reads own ${col}`, () => assertSucceeds(B.doc(`${col}/${k}b`).get()));
    await t(`B cannot read A's ${col}`, () => assertFails(B.doc(`${col}/${k}a`).get()));
  }

  await t('query notes where user_id == uid succeeds', () =>
    assertSucceeds(A.collection('notes').where('user_id', '==', 'ua').get()));
  await t('unfiltered notes query fails', () => assertFails(A.collection('notes').get()));
  await t("query other user's notes fails", () =>
    assertFails(A.collection('notes').where('user_id', '==', 'ub').get()));

  const writeTargets = [
    'notes/na', 'notes/new', 'reminders/ra', 'note_images/ia', 'users/ua',
    'allowed_users/a@x.com', 'allowed_users/b@x.com', 'system/heartbeat',
  ];
  for (const [label, db] of [['owner A', A], ['member B', B]]) {
    for (const p of writeTargets) {
      await t(`${label} cannot set ${p}`, () => assertFails(db.doc(p).set({ user_id: 'ua', z: 1 })));
      await t(`${label} cannot update ${p}`, () => assertFails(db.doc(p).update({ z: 1 })));
      await t(`${label} cannot delete ${p}`, () => assertFails(db.doc(p).delete()));
    }
  }

  await t('unauthenticated cannot read notes', () => assertFails(anon.doc('notes/na').get()));
  await t('unauthenticated cannot read daily_news_reports', () =>
    assertFails(anon.doc('daily_news_reports/2026-11-05').get()));

  await t('non-whitelisted user cannot read own note', async () => {
    await env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc('notes/nc').set({ user_id: 'uc' }));
    await assertFails(C.doc('notes/nc').get());
  });
  await t('password provider cannot read own note', () => assertFails(pw.doc('notes/na').get()));
  await t('unverified email cannot read own note', () => assertFails(unverified.doc('notes/na').get()));

  await t('member reads daily_news_reports', () => assertSucceeds(B.doc('daily_news_reports/2026-11-05').get()));
  await t('member reads system/heartbeat', () => assertSucceeds(B.doc('system/heartbeat').get()));
  for (const p of ['system/heartbeat_alert', 'allowed_users/a@x.com', 'google_tokens/t', 'bot_boots/b', 'wiki_concepts/w']) {
    await t(`member cannot read ${p}`, () => assertFails(B.doc(p).get()));
    await t(`owner cannot read ${p}`, () => assertFails(A.doc(p).get()));
  }

  await t('owner reads daily_email_reports', () => assertSucceeds(A.doc('daily_email_reports/e1').get()));
  await t('member cannot read daily_email_reports', () => assertFails(B.doc('daily_email_reports/e1').get()));

  await t('user reads own users doc', () => assertSucceeds(A.doc('users/ua').get()));
  await t('user cannot read other users doc', () => assertFails(A.doc('users/ub').get()));
  await t('A reads own usage', () => assertSucceeds(A.doc('usage/ua_2026-11-05').get()));
  await t('B cannot read A usage', () => assertFails(B.doc('usage/ua_2026-11-05').get()));

  await t('uppercase email token matches allowlist', () => assertSucceeds(upper.doc('notes/na').get()));

  await env.cleanup();

  const failed = results.filter((r) => !r.ok);
  for (const r of failed) console.error(`FAIL ${r.name}: ${r.err}`);
  console.log(`firestore rules: ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
