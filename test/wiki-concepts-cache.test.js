const assert = require('node:assert/strict');

const firebaseAdminPath = require.resolve('firebase-admin');
const dbPath = require.resolve('../db.js');
let readCount = 0;

const conceptDoc = {
  id: 'concept-1',
  data: () => ({
    title: '概念一',
    note_ids: ['note-1'],
  }),
};

const conceptCollection = {
  orderBy: () => ({
    get: async () => {
      readCount++;
      return { docs: [conceptDoc] };
    },
  }),
  doc: () => ({
    set: async () => {},
    get: async () => ({ exists: true, data: () => ({ note_ids: ['note-1'], stale: false }) }),
    update: async () => {},
  }),
  limit: () => ({ get: async () => ({ empty: true, docs: [] }) }),
};

const firestore = () => ({
  collection: () => conceptCollection,
  batch: () => ({ set: () => {}, commit: async () => {} }),
});
firestore.FieldValue = {
  serverTimestamp: () => 'timestamp',
  arrayUnion: value => value,
  arrayRemove: value => value,
};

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

const {
  initDb,
  getAllWikiConcepts,
  upsertWikiConcept,
  markWikiConceptsStale,
  removeNoteFromWikiConcepts,
  resetWikiConcepts,
} = require('../db.js');

async function run() {
  await initDb();

  const first = await getAllWikiConcepts();
  const second = await getAllWikiConcepts();
  assert.equal(readCount, 1);
  assert.strictEqual(second, first);

  await upsertWikiConcept('concept-1', {}, 'note-1');
  await getAllWikiConcepts();
  assert.equal(readCount, 2);

  await markWikiConceptsStale(['concept-1']);
  await getAllWikiConcepts();
  assert.equal(readCount, 3);

  await removeNoteFromWikiConcepts('note-1', ['concept-1']);
  await getAllWikiConcepts();
  assert.equal(readCount, 4);

  await resetWikiConcepts();
  await getAllWikiConcepts();
  assert.equal(readCount, 5);

  console.log('wiki concepts cache tests passed');
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
