const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { backupCollections } = require('../scripts/backup-firestore');

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'burnish-backup-test-'));
  try {
    const instant = '2026-11-05T17:30:00.000Z';
    const timestamp = { toDate: () => new Date(instant) };
    const collections = ['notes', 'reminders', 'note_categories', 'wiki_concepts', 'daily_news_reports'];
    const input = {
      notes: [
        { id: 'note-1', data: { title: '測試筆記', count: 3, active: true, empty: null, created: timestamp, nested: { at: timestamp }, list: [timestamp, { at: timestamp }] } },
        { id: 'note-2', data: { title: '第二筆', tags: ['one', 'two'] } },
      ],
      reminders: [{ id: 'reminder-1', data: { content: '喝水' } }],
      note_categories: [],
      wiki_concepts: [{ id: 'concept-1', data: { name: 'idea' } }],
      daily_news_reports: [],
    };
    const db = { collection: name => ({ get: async () => ({
      docs: input[name].map(doc => ({ id: doc.id, data: () => doc.data })),
    }) }) };
    const result = await backupCollections(db, { outRoot: root, now: new Date(instant) });
    const outDir = path.join(root, '20261106-013000');
    assert.equal(result.outDir, outDir);
    assert.deepEqual(fs.readdirSync(outDir).sort(), [...collections.map(name => `${name}.json`), 'manifest.json'].sort());
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.created_at, instant);
    for (const name of collections) {
      const docs = JSON.parse(fs.readFileSync(path.join(outDir, `${name}.json`), 'utf8'));
      assert.equal(docs.length, input[name].length);
      assert.equal(manifest.collections[name], docs.length);
      assert.equal(result.counts[name], docs.length);
    }
    const read = name => JSON.parse(fs.readFileSync(path.join(outDir, `${name}.json`), 'utf8'));
    const encoded = { __type: 'timestamp', value: instant };
    assert.deepEqual(read('notes'), [
      { id: 'note-1', data: { title: '測試筆記', count: 3, active: true, empty: null, created: encoded, nested: { at: encoded }, list: [encoded, { at: encoded }] } },
      { id: 'note-2', data: { title: '第二筆', tags: ['one', 'two'] } },
    ]);
    assert.deepEqual(read('reminders'), [{ id: 'reminder-1', data: { content: '喝水' } }]);
    assert.deepEqual(read('wiki_concepts'), [{ id: 'concept-1', data: { name: 'idea' } }]);
    assert.deepEqual(read('note_categories'), []);
    assert.deepEqual(read('daily_news_reports'), []);
    assert.equal(manifest.collections.note_categories, 0);
    assert.equal(manifest.collections.daily_news_reports, 0);

    const failure = new Error('simulated read failure');
    const failingDb = { collection: () => ({ get: async () => { throw failure; } }) };
    await assert.rejects(backupCollections(failingDb, { collections: ['notes'], outRoot: root, now: new Date(instant) }), error => error === failure);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('backup firestore tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
