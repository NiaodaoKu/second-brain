const assert = require('node:assert/strict');
const { migrateUserId } = require('../scripts/migrate-user-id');

const OWNER = 'ownerUid1234567890';
const NAMES = ['notes', 'reminders', 'note_categories', 'wiki_concepts'];

function makeDb(seed) {
  const store = {};
  for (const name of NAMES) store[name] = new Map(Object.entries(seed[name] || {}).map(([id, d]) => [id, { ...d }]));
  const writes = [];
  const batches = [];
  const refFor = (name, id) => ({
    id,
    update: async data => { writes.push({ name, id, data, batch: false }); Object.assign(store[name].get(id), data); },
    __name: name,
  });
  const db = {
    store, writes, batches,
    collection: name => ({
      get: async () => ({ docs: [...store[name].entries()].map(([id, d]) => ({ id, data: () => ({ ...d }), ref: refFor(name, id) })) }),
    }),
    batch: () => {
      const ops = [];
      batches.push(ops);
      return {
        update: (ref, data) => { ops.push({ name: ref.__name, id: ref.id, data }); },
        commit: async () => {
          for (const op of ops) {
            writes.push({ ...op, batch: true });
            Object.assign(store[op.name].get(op.id), op.data);
          }
        },
      };
    },
  };
  return db;
}

const snapshot = db => JSON.stringify(Object.fromEntries(NAMES.map(n => [n, [...db.store[n].entries()]])));

async function run() {
  const seed = () => ({
    notes: { a: { title: 'A' }, b: { title: 'B', user_id: OWNER }, c: { title: 'C', user_id: 'someoneElse123456' }, d: { title: 'D', user_id: '' } },
    reminders: { r1: { content: 'x' } },
    note_categories: {},
    wiki_concepts: { w1: { name: 'n' }, w2: { name: 'm' } },
  });

  {
    const db = makeDb(seed());
    const before = snapshot(db);
    const s = await migrateUserId(db, OWNER);
    assert.equal(db.writes.length, 0);
    assert.equal(db.batches.length, 0);
    assert.equal(snapshot(db), before);
    assert.deepEqual(s.notes, { total: 4, missing: 2, updated: 0, other_owner: 1, sampleIds: ['a', 'd'] });
    assert.equal(s.reminders.missing, 1);
    assert.equal(s.note_categories.total, 0);
    assert.deepEqual(s.wiki_concepts.sampleIds, ['w1', 'w2']);
  }

  {
    const db = makeDb(seed());
    const s = await migrateUserId(db, OWNER, { apply: true });
    assert.equal(db.writes.length, 5);
    assert.ok(db.writes.every(w => w.batch));
    for (const w of db.writes) assert.deepEqual(w.data, { user_id: OWNER });
    assert.deepEqual(db.store.notes.get('a'), { title: 'A', user_id: OWNER });
    assert.deepEqual(db.store.notes.get('d'), { title: 'D', user_id: OWNER });
    assert.deepEqual(db.store.reminders.get('r1'), { content: 'x', user_id: OWNER });
    assert.equal(s.notes.updated, 2);
    assert.equal(s.wiki_concepts.updated, 2);

    assert.deepEqual(db.store.notes.get('b'), { title: 'B', user_id: OWNER });
    assert.deepEqual(db.store.notes.get('c'), { title: 'C', user_id: 'someoneElse123456' });
    assert.equal(s.notes.other_owner, 1);
    assert.ok(!db.writes.some(w => w.id === 'b' || w.id === 'c'));

    const after = snapshot(db);
    const writesBefore = db.writes.length;
    const s2 = await migrateUserId(db, OWNER, { apply: true });
    assert.equal(db.writes.length, writesBefore);
    assert.equal(snapshot(db), after);
    for (const name of NAMES) {
      assert.equal(s2[name].updated, 0);
      assert.equal(s2[name].missing, 0);
    }
  }

  {
    const many = {};
    for (let i = 0; i < 850; i++) many[`n${i}`] = { title: String(i) };
    const db = makeDb({ notes: many });
    const s = await migrateUserId(db, OWNER, { apply: true });
    assert.equal(s.notes.updated, 850);
    assert.equal(s.notes.sampleIds.length, 5);
    assert.equal(db.batches.length, 3);
    assert.ok(db.batches.every(ops => ops.length <= 400));
    assert.equal(db.batches.reduce((n, ops) => n + ops.length, 0), 850);
  }

  for (const bad of ['', 'short', 'has space 1234567', 'with/slash1234567', 'x'.repeat(129), null, undefined, 123456789012]) {
    const db = makeDb(seed());
    await assert.rejects(() => migrateUserId(db, bad, { apply: true }));
    assert.equal(db.writes.length, 0);
    assert.equal(db.batches.length, 0);
  }

  console.log('migrate-user-id tests passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
