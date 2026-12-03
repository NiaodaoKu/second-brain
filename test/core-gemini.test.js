const assert = require('node:assert/strict');
const { createGeminiWithRetry } = require('../core/gemini');

function setup(outcomes) {
  const calls = [];
  const sleeps = [];
  const geminiWithRetry = createGeminiWithRetry({
    generate: async params => {
      calls.push(params.model);
      const next = outcomes.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: async ms => { sleeps.push(ms); },
    log: () => {},
  });
  return { geminiWithRetry, calls, sleeps };
}

const busy = () => new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"high demand"}}');

async function run() {
  {
    const { geminiWithRetry, calls, sleeps } = setup([busy(), { text: 'ok' }]);
    const result = await geminiWithRetry({ model: 'gemini-3.5-flash-lite' });
    assert.equal(result.text, 'ok');
    assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'], '503 先換備援模型');
    assert.deepEqual(sleeps, [], '換模型不需要等待');
  }
  {
    const { geminiWithRetry, calls } = setup([new Error('You exceeded your current quota'), { text: 'ok' }]);
    await geminiWithRetry({ model: 'gemini-3.1-flash-lite' });
    assert.deepEqual(calls, ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'], '單一模型額度用完改用另一個');
  }
  {
    const { geminiWithRetry, calls, sleeps } = setup([busy(), busy(), { text: 'ok' }]);
    await geminiWithRetry({ model: 'gemini-3.5-flash-lite' });
    assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite'], '只換一次模型');
    assert.deepEqual(sleeps, [4000], '備援也忙時退回原本的等待重試');
  }
  {
    const { geminiWithRetry, calls } = setup([busy(), { text: 'ok' }]);
    await geminiWithRetry({ model: 'gemini-3.5-flash-lite', config: { tools: [{ googleSearch: {} }] } });
    assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite'], '用 Google 搜尋的呼叫不換模型');
  }
  {
    const { geminiWithRetry, calls } = setup([new Error('invalid argument')]);
    await assert.rejects(geminiWithRetry({ model: 'gemini-3.5-flash-lite' }), /invalid argument/);
    assert.equal(calls.length, 1, '非暫時性錯誤直接丟出');
  }
  {
    const never = createGeminiWithRetry({ generate: () => new Promise(() => {}), sleep: async () => {}, log: () => {} });
    await assert.rejects(never({ model: 'unknown-model' }, 1, 4000, 10), /timeout/, '逾時會丟出 timeout');
  }
  console.log('core gemini tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
