const assert = require('node:assert/strict');
const adminPath = require.resolve('firebase-admin');
const records = new Map();
const firestore = () => ({ collection: name => {
  assert.equal(name, 'brain_reply_sources');
  return { doc: id => ({
    set: async value => records.set(id, value),
    get: async () => ({ exists: records.has(id), data: () => records.get(id) }),
  }) };
} });
require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: {
  initializeApp: () => {}, credential: { cert: () => ({}) }, firestore,
} };
process.env.FIREBASE_PRIVATE_KEY = 'test';
const { initDb, saveBrainReplySources, getBrainReplySources } = require('../db');
async function run() {
  await initDb();
  await saveBrainReplySources('answer', ['note-1', 'note-2']);
  assert.deepEqual(await getBrainReplySources('answer'), ['note-1', 'note-2']);
  assert.deepEqual(await getBrainReplySources('missing'), []);
  console.log('brain reply source storage tests passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
