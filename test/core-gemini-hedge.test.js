const assert = require('node:assert/strict');
const { createHedgedGemini } = require('../core/gemini');
const { organizeTextNote } = require('../core/notes');

const PRIMARY = 'gemini-3.5-flash-lite';
const FALLBACK = 'gemini-3.1-flash-lite';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const busy = () => new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"high demand"}}');

function setup(behaviors, options = {}) {
  const calls = [];
  const hedged = createHedgedGemini({
    generate: async params => {
      calls.push(params.model);
      return behaviors[params.model](params);
    },
    hedgeAfterMs: 40,
    timeoutMs: 400,
    log: () => {},
    ...options,
  });
  return { hedged, calls };
}

(async () => {
  {
    const { hedged, calls } = setup({ [PRIMARY]: async () => ({ text: 'fast' }) });
    assert.equal((await hedged({ model: PRIMARY })).text, 'fast');
    await sleep(80);
    assert.deepEqual(calls, [PRIMARY], '主模型夠快時不送備援');
  }
  {
    const { hedged, calls } = setup({
      [PRIMARY]: async () => { await sleep(250); return { text: 'slow' }; },
      [FALLBACK]: async () => ({ text: 'backup' }),
    });
    assert.equal((await hedged({ model: PRIMARY })).text, 'backup');
    assert.deepEqual(calls, [PRIMARY, FALLBACK], '主模型太慢時備援先回來就用備援');
  }
  {
    const { hedged, calls } = setup({
      [PRIMARY]: async () => { await sleep(60); return { text: 'primary' }; },
      [FALLBACK]: async () => { await sleep(300); return { text: 'backup' }; },
    });
    assert.equal((await hedged({ model: PRIMARY })).text, 'primary', '備援較慢時仍採用先成功的主模型');
    assert.deepEqual(calls, [PRIMARY, FALLBACK]);
  }
  {
    const start = Date.now();
    const { hedged, calls } = setup({
      [PRIMARY]: async () => { throw busy(); },
      [FALLBACK]: async () => ({ text: 'backup' }),
    }, { hedgeAfterMs: 5000 });
    assert.equal((await hedged({ model: PRIMARY })).text, 'backup');
    assert.deepEqual(calls, [PRIMARY, FALLBACK]);
    assert.ok(Date.now() - start < 200, '503 時立即啟動備援，不等 hedgeAfterMs');
  }
  {
    const { hedged } = setup({
      [PRIMARY]: async () => { throw busy(); },
      [FALLBACK]: async () => { throw new Error('fallback down'); },
    });
    await assert.rejects(hedged({ model: PRIMARY }), /fallback down/, '兩個都失敗才丟出');
  }
  {
    const { hedged } = setup({
      [PRIMARY]: async () => { throw new Error('invalid argument'); },
      [FALLBACK]: async () => ({ text: 'never' }),
    }, { hedgeAfterMs: 5000 });
    await assert.rejects(hedged({ model: PRIMARY }), /invalid argument/, '非暫時性錯誤且尚未備援時直接丟出');
  }
  {
    const { hedged } = setup({
      [PRIMARY]: () => new Promise(() => {}),
      [FALLBACK]: () => new Promise(() => {}),
    }, { timeoutMs: 120 });
    await assert.rejects(hedged({ model: PRIMARY }), /timeout/, '整體逾時丟出含 timeout 的錯誤');
  }
  {
    const { hedged, calls } = setup({
      [PRIMARY]: async () => { await sleep(120); return { text: 'search' }; },
      [FALLBACK]: async () => ({ text: 'never' }),
    });
    const result = await hedged({ model: PRIMARY, config: { tools: [{ googleSearch: {} }] } });
    assert.equal(result.text, 'search');
    assert.deepEqual(calls, [PRIMARY], '用 Google 搜尋時不送備援');
  }
  {
    const { hedged, calls } = setup({ unknown: async () => { await sleep(120); return { text: 'ok' }; } });
    assert.equal((await hedged({ model: 'unknown' })).text, 'ok');
    assert.deepEqual(calls, ['unknown'], '沒有備援模型時不送備援');
  }
  {
    const { hedged } = setup({
      [PRIMARY]: async () => { await sleep(100); return { text: 'late' }; },
      [FALLBACK]: async () => ({ text: 'backup' }),
    });
    assert.equal((await hedged({ model: PRIMARY }, 5, 4000, 20000)).text, 'backup', '多餘參數被忽略');
    await sleep(120);
  }

  {
    const calls = [];
    const gemini = async params => {
      calls.push(params.model);
      return { text: JSON.stringify({ category: ' 咖啡學 ', title: '標題', organized_content: '內容' }) };
    };
    const result = await organizeTextNote({ gemini, text: 'x', categories: ['工作', '其他'], model: FALLBACK, reviewCategory: false });
    assert.deepEqual(calls, [FALLBACK], 'reviewCategory:false 只呼叫一次 Gemini 並使用指定模型');
    assert.equal(result.category, '咖啡學');
    assert.equal(result.isNewCategory, true);
  }
  {
    const gemini = async () => ({ text: JSON.stringify({ category: '工 作', title: 't', organized_content: 'c' }) });
    const known = await organizeTextNote({ gemini, text: 'x', categories: ['工作', '其他'], reviewCategory: false });
    assert.equal(known.category, '工作', '候選分類比對到既有分類時沿用既有名稱');
    const bad = await organizeTextNote({
      gemini: async () => ({ text: JSON.stringify({ category: '!', title: 't', organized_content: 'c' }) }),
      text: 'x', categories: ['工作', '其他'], reviewCategory: false,
    });
    assert.equal(bad.category, '其他', '候選分類不合法時歸入其他');
  }
  console.log('core gemini hedge tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
