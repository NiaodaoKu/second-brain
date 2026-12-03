const assert = require('node:assert/strict');
const { buildBrainPrompt, queryBrain, isDetailedBrainQuery, formatDetailedBrainNotes } = require('../core/brain');

const notes = [
  { id: 'n1', category: '旅遊', summary: '庫克山', content: '直升機預訂', message_url: 'http://x/1' },
  { id: 'n2', category: '旅遊', summary: '租車', content: '租車資訊' },
];
const fake = text => async () => ({ text });

(async () => {
  const prompt = buildBrainPrompt({ notes, question: '庫克山', historyLines: [{ role: 'user', content: 'Q1' }, { role: 'assistant', content: 'A1' }], detailed: false });
  assert.match(prompt, /你是一個個人的「第二大腦」檢索助理/);
  assert.match(prompt, /\[1\] ID:n1 \| 類別:旅遊 \| 標題:庫克山 \| 內容:直升機預訂 \| 網址:http:\/\/x\/1/);
  assert.match(prompt, /網址:無/);
  assert.match(prompt, /User: Q1\nBot: A1/);
  assert.match(prompt, /【使用者問題】\n庫克山/);
  assert.match(prompt, /"reply": "回答的完整內容"/);
  const detailedPrompt = buildBrainPrompt({ notes: [notes[1]], question: '詳細列出', detailed: true, candidateSet: new Set(['n2']), candidateOnly: true });
  assert.match(detailedPrompt, /這是詳細查詢/);
  assert.match(detailedPrompt, /\[1\] 候選 ID:n2/);
  assert.match(detailedPrompt, /只包含概念索引預選出的候選原始筆記/);
  assert.equal(isDetailedBrainQuery('詳細列出庫克山'), true);
  assert.equal(isDetailedBrainQuery('庫克山'), false);
  assert.match(formatDetailedBrainNotes(notes), /## 庫克山\n類別：旅遊/);

  assert.deepEqual(await queryBrain({ gemini: fake('{}'), notes: [], question: 'q' }), { reply: '🧠 大腦中目前沒有任何紀錄喔。', found: false, referencedNoteIds: [] });

  const notFound = '🧠 **大腦中沒有這個紀錄喔。**';
  assert.deepEqual(await queryBrain({ gemini: fake('{"found":false,"reply":"NOT_FOUND","referencedNoteIds":[]}'), notes, question: 'q' }), { found: false, reply: notFound, referencedNoteIds: [] });
  assert.deepEqual(await queryBrain({ gemini: fake('{"found":true,"reply":"NOT_FOUND"}'), notes, question: 'q' }), { found: false, reply: notFound, referencedNoteIds: [] });

  const found = await queryBrain({ gemini: fake('{"found":true,"reply":"摘要","referencedNoteIds":["n1","n1","zzz"]}'), notes, question: '庫克山' });
  assert.deepEqual(found, { found: true, reply: '摘要', referencedNoteIds: ['n1'] });

  const detailed = await queryBrain({ gemini: fake('{"found":true,"referencedNoteIds":["n2","bad"]}'), notes, question: '詳細列出租車' });
  assert.equal(detailed.found, true);
  assert.deepEqual(detailed.referencedNoteIds, ['n2']);
  assert.match(detailed.reply, /## 租車/);

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await queryBrain({ gemini: fake('純文字回答'), notes, question: 'q' }), { found: true, reply: '純文字回答', referencedNoteIds: [] });
    assert.deepEqual(await queryBrain({ gemini: fake('NOT_FOUND'), notes, question: 'q' }), { found: false, reply: notFound, referencedNoteIds: [] });
  } finally { console.warn = origWarn; }

  const calls = [];
  await queryBrain({ gemini: async (p, ...rest) => { calls.push({ p, rest }); return { text: '{"found":false}' }; }, notes, question: 'q', retry: { retries: 3, delayMs: 2000, timeoutMs: 20000 } });
  assert.equal(calls[0].p.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(calls[0].rest, [3, 2000, 20000]);

  const origError = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await queryBrain({ gemini: async () => { throw new Error('down'); }, notes, question: 'q' }), { found: false, reply: '🧠 查詢時發生錯誤。', referencedNoteIds: [], error: 'query_failed' });
  } finally { console.error = origError; }
  console.log('core brain tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
