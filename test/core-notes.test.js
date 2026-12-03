const assert = require('node:assert/strict');
const { getUserNotes } = require('../core/notes');
const { normalizeIntent } = require('../core/intent');

(async () => {
  const all = [
    { id: 'a', user_id: 'u1' }, { id: 'b', user_id: 'u2' },
    { id: 'c', user_id: 'u1' }, { id: 'd', user_id: 'u1' },
  ];
  const calls = [];
  const getNotesByUser = async (uid, limit) => { calls.push({ uid, limit }); return all.filter(n => n.user_id === uid).slice(0, limit); };
  assert.deepEqual((await getUserNotes({ getNotesByUser }, 'u1')).map(n => n.id), ['a', 'c', 'd']);
  assert.deepEqual(calls[0], { uid: 'u1', limit: 500 });
  assert.deepEqual((await getUserNotes({ getNotesByUser }, 'u1', { limit: 2 })).map(n => n.id), ['a', 'c']);
  assert.deepEqual((await getUserNotes({ getNotesByUser }, 'u2')).map(n => n.id), ['b']);
  await assert.rejects(() => getUserNotes({ getNotesByUser }, ''), /userId/);

  assert.deepEqual(normalizeIntent({ action: 'SAVE_NOTE', confidence: 0.9 }), { ok: true, action: 'SAVE_NOTE', confidence: 0.9, needs_expansion: false });
  assert.deepEqual(normalizeIntent(null), { ok: false, error: 'classification_failed' });
  assert.deepEqual(normalizeIntent({ confidence: 1 }), { ok: false, error: 'classification_failed' });
  console.log('core notes tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
