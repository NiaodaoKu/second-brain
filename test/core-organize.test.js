const assert = require('node:assert/strict');
const { buildOrganizePrompt, organizeTextNote, parseJsonObject, appendSourceLinks, normalizeTags } = require('../core/notes');
const { buildReminderPrompt, parseReminderTime } = require('../core/reminders');

(async () => {
  const categories = ['統計學', '其他'];
  const prompt = buildOrganizePrompt({ originalContent: '原文ABC', categories, metadataText: '\n\nMETA', attachmentContext: '\n\nATT' });
  assert.match(prompt, /你是一個專業的「第二大腦」知識管理助理/);
  assert.match(prompt, /- 統計學\n- 其他/);
  assert.match(prompt, /原始訊息：「原文ABC」\n\nMETA\n\nATT/);
  assert.match(prompt, /"organized_content"/);

  assert.deepEqual(normalizeTags(['ai 工具', '統計學', 'x/y', 7, '', '新主題', '第四個'], { first: '統計學', known: ['AI工具'] }), ['統計學', 'AI工具', '新主題']);
  assert.deepEqual(normalizeTags('不是陣列', { first: '其他' }), ['其他']);
  assert.match(buildOrganizePrompt({ originalContent: 'x', categories, tags: ['旅行', '咖啡'] }), /既有標籤（優先沿用，近義詞用既有名稱）：旅行、咖啡/);
  assert.match(buildOrganizePrompt({ originalContent: 'x', categories }), /既有標籤（優先沿用，近義詞用既有名稱）：無/);

  assert.deepEqual(parseJsonObject('前言 {"a":1} 後語'), { a: 1 });
  assert.equal(appendSourceLinks('x', '沒有網址'), 'x');
  assert.equal(appendSourceLinks('x', 'see http://a.com/1 and https://b.org'), 'x\n\n**🔗 參考連結：**\nhttp://a.com/1\nhttps://b.org');

  const calls = [];
  const gemini = async (params, ...rest) => {
    calls.push({ params, rest });
    return { text: '{"category":"統計學","tags":["統計學","迴歸分析"],"title":"標題","organized_content":"- 重點"}' };
  };
  const note = await organizeTextNote({ gemini, text: '看這個 https://example.com/a', categories });
  assert.deepEqual(note, {
    category: '統計學', isNewCategory: false, tags: ['統計學', '迴歸分析'], summary: '標題',
    content: '- 重點\n\n**🔗 參考連結：**\nhttps://example.com/a',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.model, 'gemini-3.1-flash-lite');
  assert.deepEqual(calls[0].rest, [5, 4000, 20000]);

  const noTitle = await organizeTextNote({
    gemini: async () => ({ text: '{"category":"統計學","organized_content":""}' }),
    text: '這是一段超過十五個字的原始訊息內容', categories,
  });
  assert.equal(noTitle.summary, '這是一段超過十五個字的原始訊息');
  assert.equal(noTitle.content, '這是一段超過十五個字的原始訊息內容');

  const reviewCalls = [];
  const reviewed = await organizeTextNote({
    gemini: async params => {
      reviewCalls.push(params);
      return reviewCalls.length === 1
        ? { text: '{"category":"其他","title":"t","organized_content":"c"}' }
        : { text: '{"category":"資料庫","create_new":true}' };
    },
    text: '資料庫筆記', categories,
  });
  assert.equal(reviewCalls.length, 2);
  assert.equal(reviewed.category, '資料庫');
  assert.equal(reviewed.isNewCategory, true);

  await assert.rejects(() => organizeTextNote({ gemini: async () => { throw new Error('down'); }, text: 'x', categories }), /down/);

  const rp = buildReminderPrompt('明天提醒我喝水', '2026-11-06T09:00:00+08:00');
  assert.match(rp, /使用者輸入了一句話：「明天提醒我喝水」/);
  assert.match(rp, /當前台北時間 2026-11-06T09:00:00\+08:00 為基準/);
  assert.match(rp, /"recurring": boolean/);
  assert.match(rp, /只要回傳 JSON 字串即可，不要有 markdown 符號。$/);

  const rcalls = [];
  const parsed = await parseReminderTime({
    gemini: async (p, ...rest) => { rcalls.push({ p, rest }); return { text: '```json\n{"scheduledAt":"2026-11-07T09:00:00+08:00","task":"喝水"}\n```' }; },
    text: '明天提醒我喝水', nowIso: '2026-11-06T09:00:00+08:00', retry: { retries: 3, delayMs: 2000, timeoutMs: 20000 },
  });
  assert.deepEqual(parsed, { scheduledAt: '2026-11-07T09:00:00+08:00', task: '喝水' });
  assert.equal(rcalls[0].p.model, 'gemini-3.1-flash-lite');
  assert.deepEqual(rcalls[0].rest, [3, 2000, 20000]);

  const recurringParsed = await parseReminderTime({
    gemini: async () => ({ text: '{"task":"節氣名稱","recurring":true}' }), text: '每個節氣提醒我', nowIso: 'n',
  });
  assert.equal(recurringParsed.recurring, true);

  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal(await parseReminderTime({ gemini: async () => ({ text: 'bad json' }), text: 'x', nowIso: 'n' }), null);
    assert.equal(await parseReminderTime({ gemini: async () => ({ text: '{"task":"a"}' }), text: 'x', nowIso: 'n' }), null);
    assert.equal(await parseReminderTime({ gemini: async () => { throw new Error('down'); }, text: 'x', nowIso: 'n' }), null);
  } finally { console.error = origError; }
  console.log('core organize/reminder tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
