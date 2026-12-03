const assert = require('node:assert/strict');

const firebaseAdminPath = require.resolve('firebase-admin');
const dbPath = require.resolve('../db.js');
let legacyReads = 0;
let storedNames = ['資料庫'];

const firestore = () => ({
  collection: name => {
    if (name === 'notes') return {
      select: field => {
        assert.equal(field, 'category');
        return { get: async () => {
          legacyReads++;
          return { docs: [{ data: () => ({ category: '資訊網路' }) }] };
        } };
      },
    };
    if (name === 'note_categories') return {
      get: async () => ({ docs: storedNames.map(category => ({ data: () => ({ name: category }) })) }),
      doc: category => ({ set: async () => { storedNames.push(category); } }),
    };
    throw new Error(`unexpected collection: ${name}`);
  },
});

require.cache[firebaseAdminPath] = {
  id: firebaseAdminPath,
  filename: firebaseAdminPath,
  loaded: true,
  exports: {
    initializeApp: () => {},
    credential: { cert: () => ({}) },
    firestore,
  },
};
delete require.cache[dbPath];
process.env.FIREBASE_PRIVATE_KEY = 'test';

const { initDb, getNoteCategories, saveNoteCategory } = require('../db.js');

async function run() {
  await initDb();
  assert.deepEqual(await getNoteCategories(), ['資訊網路', '資料庫']);
  assert.deepEqual(await getNoteCategories(), ['資訊網路', '資料庫']);
  assert.equal(legacyReads, 1);
  await saveNoteCategory('財務報表');
  assert.deepEqual(await getNoteCategories(), ['資訊網路', '資料庫', '財務報表']);
  console.log('note category storage tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
