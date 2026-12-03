const assert = require('node:assert/strict');
const { buildIntentPrompt, classifyIntent, INTENT_SCHEMA } = require('../core/intent');

(async () => {
  const prompt = buildIntentPrompt({ text: '你好嗎', historyContext: 'User: hi', hasAttachments: true, contextHint: 'HINT' });
  assert.match(prompt, /你是一個超級智慧路由助理/);
  assert.match(prompt, /HINT/);
  assert.match(prompt, /User: hi/);
  assert.match(prompt, /【使用者最新輸入】\n你好嗎/);
  assert.match(prompt, /【包含附件\/圖片】: 是/);
  assert.match(buildIntentPrompt({ text: 'x' }), /【包含附件\/圖片】: 否/);
  assert.match(prompt, /嚴格只回傳 JSON \(不要 markdown\)。$/);
  assert.ok(INTENT_SCHEMA.properties.action.enum.includes('QUERY_BRAIN'));

  const calls = [];
  const ok = await classifyIntent({
    gemini: async (params, ...rest) => { calls.push({ params, rest }); return { text: '{"action":"SAVE_NOTE","confidence":0.9,"needs_expansion":false}' }; },
    text: '記一下', retry: { retries: 3, delayMs: 2000, timeoutMs: 20000 },
  });
  assert.deepEqual(ok, { ok: true, action: 'SAVE_NOTE', confidence: 0.9, needs_expansion: false });
  assert.equal(calls[0].params.model, 'gemini-3.5-flash-lite');
  assert.equal(calls[0].params.config.temperature, 0.1);
  assert.equal(calls[0].params.config.responseMimeType, 'application/json');
  assert.deepEqual(calls[0].rest, [3, 2000, 20000]);

  const origError = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await classifyIntent({ gemini: async () => { throw new Error('boom'); }, text: 'x' }), { ok: false, error: 'classification_failed' });
    assert.deepEqual(await classifyIntent({ gemini: async () => ({ text: 'not json' }), text: 'x' }), { ok: false, error: 'classification_failed' });
    assert.deepEqual(await classifyIntent({ gemini: async () => ({ text: '{"confidence":1}' }), text: 'x' }), { ok: false, error: 'classification_failed' });
  } finally { console.error = origError; }
  console.log('core intent tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });

{
  const { isVagueReference } = require('../core/intent');
  for (const t of ['那個…上次說的那個', '這個', '嗯…那個', '剛剛說的那個啊？']) assert.equal(isVagueReference(t), true, t);
  for (const t of ['那個 OS 考試', '上次說的報告交了嗎', 'OS 期中考考哪幾章？', '提醒我喝水', '', '這個好吃']) assert.equal(isVagueReference(t), false, t);
  console.log('isVagueReference ok');
}
