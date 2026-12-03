const assert = require('node:assert/strict');
const { claimReminder, processDueReminders } = require('../core/reminders');

const timestamp = ms => ({ toMillis: () => ms });

function fakeFirestore(initial, simultaneousReads = 0) {
  const docs = new Map(Object.entries(initial).map(([id, data]) => [id, { data: { ...data }, version: 0 }]));
  let readsAtGate = 0;
  let openGate;
  const gate = simultaneousReads ? new Promise(resolve => { openGate = resolve; }) : null;
  let retries = 0;

  const db = {
    collection(name) {
      assert.equal(name, 'reminders');
      return { doc: id => ({ id }) };
    },
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const reads = new Map();
        const updates = new Map();
        const tx = {
          async get(ref) {
            const current = docs.get(ref.id);
            reads.set(ref.id, current?.version ?? -1);
            const data = current && { ...current.data };
            if (gate && readsAtGate < simultaneousReads) {
              readsAtGate++;
              if (readsAtGate === simultaneousReads) openGate();
              await gate;
            }
            return { exists: Boolean(current), data: () => data };
          },
          update(ref, fields) {
            updates.set(ref.id, { ...updates.get(ref.id), ...fields });
          },
        };
        const result = await fn(tx);
        if ([...reads].some(([id, version]) => (docs.get(id)?.version ?? -1) !== version)) {
          retries++;
          continue;
        }
        for (const [id, fields] of updates) {
          const current = docs.get(id);
          if (!current) throw new Error('update on missing document');
          docs.set(id, { data: { ...current.data, ...fields }, version: current.version + 1 });
        }
        return result;
      }
      throw new Error('transaction retry limit');
    },
  };
  return { db, read: id => docs.get(id)?.data, retries: () => retries };
}

(async () => {
  const concurrent = fakeFirestore({ r: { count: 0 } }, 2);
  const increment = () => concurrent.db.runTransaction(async tx => {
    const ref = concurrent.db.collection('reminders').doc('r');
    const snapshot = await tx.get(ref);
    const count = snapshot.data().count + 1;
    tx.update(ref, { count });
    return count;
  });
  assert.deepEqual((await Promise.all([increment(), increment()])).sort(), [1, 2]);
  assert.equal(concurrent.read('r').count, 2);
  assert.equal(concurrent.retries(), 1);
  console.log('fake Firestore optimistic retry self-check passed');

  assert.equal(typeof claimReminder, 'function');
  assert.equal(typeof processDueReminders, 'function');

  const now = new Date('2026-11-09T02:00:00.000Z');
  const sentAt = timestamp(now.getTime());
  const due = { id: 'due', status: 'pending', author_id: 'author', content: '喝水', user_id: 'user' };
  const shared = fakeFirestore({ due: { status: 'pending', scheduled_at: timestamp(now.getTime() - 1000) } }, 2);
  const delivered = [];
  const run = () => processDueReminders({
    listDue: async () => [due],
    claim: id => claimReminder({ db: shared.db, id, now, sentAt }),
    deliver: async reminder => { delivered.push(reminder.id); },
    release: async () => assert.fail('successful delivery must not release'),
  });
  assert.deepEqual((await Promise.all([run(), run()])).sort(), [0, 1]);
  assert.deepEqual(delivered, ['due']);
  assert.equal(shared.read('due').status, 'sent');
  assert.equal(shared.read('due').sent_at, sentAt);
  assert.equal(shared.retries(), 1);

  const states = fakeFirestore({
    sent: { status: 'sent', scheduled_at: timestamp(now.getTime() - 1000) },
    future: { status: 'pending', scheduled_at: timestamp(now.getTime() + 1000) },
    legacy: { scheduled_at: timestamp(now.getTime()) },
  });
  const claim = id => claimReminder({ db: states.db, id, now, sentAt });
  assert.equal(await claim('missing'), false);
  assert.equal(await claim('sent'), false);
  assert.equal(await claim('future'), false);
  assert.equal(await claim('legacy'), true);
  assert.equal(states.read('sent').sent_at, undefined);
  assert.equal(states.read('future').status, 'pending');
  assert.equal(states.read('legacy').status, 'sent');
  assert.equal(states.read('legacy').sent_at, sentAt);

  const claimed = [];
  const sent = [];
  const count = await processDueReminders({
    listDue: async () => [{ id: 'already', status: 'sent' }, { id: 'denied' }, { id: 'ready' }],
    claim: async id => { claimed.push(id); return id === 'ready'; },
    deliver: async reminder => { sent.push(reminder.id); },
    release: async () => assert.fail('successful delivery must not release'),
  });
  assert.equal(count, 1);
  assert.deepEqual(claimed, ['denied', 'ready']);
  assert.deepEqual(sent, ['ready']);

  const first = new Error('first delivery failed');
  const second = new Error('second delivery failed');
  const attempted = [];
  const released = [];
  await assert.rejects(processDueReminders({
    listDue: async () => [{ id: 'bad1' }, { id: 'good' }, { id: 'bad2' }],
    claim: async () => true,
    deliver: async reminder => {
      attempted.push(reminder.id);
      if (reminder.id === 'bad1') throw first;
      if (reminder.id === 'bad2') throw second;
    },
    release: async id => { released.push(id); },
  }), error => error === first);
  assert.deepEqual(attempted, ['bad1', 'good', 'bad2']);
  assert.deepEqual(released, ['bad1', 'bad2']);
  console.log('reminder flow tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
