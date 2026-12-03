const assert = require('node:assert/strict');
const {
  normalizeDailyIntelligenceReport,
  renderDailyIntelligence,
  fetchDailyNewsReport,
  resolveNewsSectionCommand,
  getNewsSectionExpansion,
  buildRssDailyReport,
  buildTrendSignalWrites,
  appendNewsStorageWarning,
  generateAiTrendWeeklyReport,
  generateMonthlyStackAudit,
} = require('../index.js');
const { mergeNewsTrendSignal } = require('../db.js');

const reportDate = '2026-07-29';
const sources = [
  { id: 1, title: 'OpenAI', url: 'https://openai.com/index/example' },
  { id: 2, title: '中央社', url: 'https://www.cna.com.tw/news/example' },
  { id: 3, title: '公視', url: 'https://news.pts.org.tw/article/example' },
  { id: 4, title: '個人部落格', url: 'https://example.com/rumor' },
];

function baseRaw() {
  return {
    market_alert: {
      title: '台股重挫 4.65%',
      move_percent: -4.65,
      is_major_event: false,
      summary: '主要原因：半導體類股與亞洲市場同步修正。',
      assessment: '目前判斷：尚無產業基本面反轉的充分證據。',
      source_ids: [2, 3],
    },
    ai_radar: [
      {
        topic_id: 'agent-browser-control',
        title: 'Agent 加強瀏覽器操作',
        summary: '發生什麼事：官方推出新的操作能力。',
        relevance: 'Burnish 值得建立固定題庫測試。',
        level: 'test',
        material_update: false,
        source_ids: [1],
      },
      {
        topic_id: 'unverified-model',
        title: '未證實的新模型',
        summary: '只有個人部落格消息。',
        relevance: '不應進入首頁。',
        level: 'action',
        material_update: true,
        source_ids: [4],
      },
    ],
    sections: {
      interviews: [
        { title: '黃仁勳談 AI 風險', summary: '黃仁勳受訪時說明 AI 風險與產業責任。', source_ids: [2] },
      ],
      ai: [
        { title: 'Agent 加強瀏覽器操作', summary: '官方公布更新。', source_ids: [1] },
        { title: '未證實的新模型', summary: '仍可在完整新聞看到。', source_ids: [4] },
      ],
      finance: [
        { title: '台股大盤', summary: '7 月 28 日加權指數收盤 20,000 點，下跌 4.65%。', source_ids: [2] },
        { title: '科技與 AI 股', summary: '全球晶片股同步走弱，訂單是否持續成長仍需後續營收資料確認。', source_ids: [2] },
        { title: '接下來觀察', summary: '留意下一次營收公告，了解公司的銷售是否仍在成長。', source_ids: [2] },
      ],
      taiwan: [
        { title: '台灣產業政策更新', summary: '新政策進入公告階段。', source_ids: [2] },
      ],
    },
  };
}

function historyForTopic(dates) {
  return dates.map(date => ({
    report_date: date,
    ai_radar: [{ topic_id: 'agent-browser-control', title: 'Agent 操作能力', summary: '前次進展' }],
  }));
}

function rssItem(section, title, hoursAgo = 1) {
  const now = new Date('2026-07-29T00:00:00Z');
  return {
    section,
    source: 'RSS 測試來源',
    title,
    summary: `${title}摘要`,
    link: `https://example.com/${encodeURIComponent(title)}`,
    publishedAt: new Date(now.getTime() - hoursAgo * 60 * 60 * 1000),
  };
}

async function run() {
  let marketSearchCalls = 0;
  let aiSearchCalls = 0;
  const generatedReport = await fetchDailyNewsReport({
    now: new Date('2026-07-29T00:00:00Z'),
    history: [],
    sources,
    generateDailyNews: async prompt => {
      assert.match(prompt, /當天最重要的財經新聞/);
      assert.match(prompt, /休市日沿用最近交易日/);
      assert.match(prompt, /科技人物訪談/);
      return { text: '已查證的新聞素材' };
    },
    generateAiEvidence: async () => {
      aiSearchCalls += 1;
      return { text: 'AI 官方查證素材' };
    },
    generateMarketEvidence: async prompt => {
      assert.match(prompt, /營收、財報、訂單、產能/);
      marketSearchCalls += 1;
      return { text: '台股專項查證素材' };
    },
    generateAnalysis: async prompt => {
      assert.match(prompt, /sections\.interviews/);
      assert.match(prompt, /當天財經新聞的摘要播報/);
      assert.match(prompt, /術語出現時在同句解釋/);
      assert.match(prompt, /不提供買賣指令/);
      return { text: JSON.stringify(baseRaw()) };
    },
  });
  assert.equal(generatedReport.source_mode, 'gemini');
  assert.ok(generatedReport.main_message.length <= 1500);
  assert.equal(marketSearchCalls, 1);
  assert.equal(aiSearchCalls, 1);

  const report = normalizeDailyIntelligenceReport(baseRaw(), {
    reportDate,
    sources,
    history: historyForTopic(['2026-07-25', '2026-07-27']),
  });
  assert.equal(report.market_alert.move_percent, -4.65);
  assert.equal(report.ai_radar[0].level, 'trend');
  assert.equal(report.ai_radar[0].show_on_main, true);
  assert.equal(report.ai_radar[1].show_on_main, false);
  assert.equal(report.sections.ai.length, 2);
  assert.equal(report.sections.interviews.length, 1);

  const message = renderDailyIntelligence(report);
  assert.ok(message.length <= 1500);
  assert.match(message, /AI 趨勢雷達/);
  assert.match(message, /科技人物訪談/);
  assert.match(message, /黃仁勳談 AI 風險/);
  assert.match(message, /更多 AI/);
  assert.match(message, /台股大盤/);
  assert.match(message, /科技與 AI 股/);
  assert.match(message, /接下來觀察/);
  assert.doesNotMatch(message, /發生什麼事|主要原因|目前判斷/);
  assert.doesNotMatch(message, /台灣焦點/);

  const crowdedReport = {
    ...report,
    ai_radar: Array.from({ length: 3 }, () => ({
      ...report.ai_radar[0], title: '模型更新'.repeat(20),
      summary: '新進展'.repeat(60), relevance: '值得測試'.repeat(40),
    })),
    sections: {
      ...report.sections,
      finance: report.sections.finance.map(item => ({ ...item, summary: item.summary.repeat(8) })),
    },
  };
  const crowdedMessage = renderDailyIntelligence(crowdedReport);
  assert.ok(crowdedMessage.length <= 1500);
  assert.match(crowdedMessage, /科技人物訪談/);
  assert.match(crowdedMessage, /台股大盤/);

  const quietMarketRaw = baseRaw();
  quietMarketRaw.market_alert.move_percent = -1.9;
  const quietMarket = normalizeDailyIntelligenceReport(quietMarketRaw, {
    reportDate,
    sources,
    history: [],
  });
  assert.equal(quietMarket.market_alert, null);

  const untrustedMarketRaw = baseRaw();
  untrustedMarketRaw.market_alert.source_ids = [4];
  const untrustedMarket = normalizeDailyIntelligenceReport(untrustedMarketRaw, {
    reportDate,
    sources,
    history: [],
  });
  assert.equal(untrustedMarket.market_alert, null);

  const singleSourceRaw = baseRaw();
  singleSourceRaw.market_alert.source_ids = [2];
  const singleSource = normalizeDailyIntelligenceReport(singleSourceRaw, {
    reportDate,
    sources,
    history: [],
  });
  assert.match(singleSource.market_alert.assessment, /單一來源/);

  const repeated = normalizeDailyIntelligenceReport(baseRaw(), {
    reportDate,
    sources,
    history: historyForTopic(['2026-07-27']),
  });
  assert.equal(repeated.ai_radar[0].show_on_main, false);
  const materialRaw = baseRaw();
  materialRaw.ai_radar[0].material_update = true;
  const material = normalizeDailyIntelligenceReport(materialRaw, {
    reportDate,
    sources,
    history: historyForTopic(['2026-07-27']),
  });
  assert.equal(material.ai_radar[0].show_on_main, true);
  const sameDayRerun = normalizeDailyIntelligenceReport(baseRaw(), {
    reportDate,
    sources,
    history: historyForTopic([reportDate]),
  });
  assert.equal(sameDayRerun.ai_radar[0].show_on_main, true);

  assert.equal(resolveNewsSectionCommand('更多 AI'), 'ai');
  assert.equal(resolveNewsSectionCommand('更多訪談'), 'interviews');
  assert.equal(resolveNewsSectionCommand('展開財經'), 'finance');
  assert.equal(resolveNewsSectionCommand('全部台灣'), null);
  assert.equal(resolveNewsSectionCommand('台股為什麼跌'), null);

  let reportReads = 0;
  const expanded = await getNewsSectionExpansion('更多 AI', {
    getLatestReport: async () => {
      reportReads += 1;
      return report;
    },
  });
  assert.equal(reportReads, 1);
  assert.match(expanded, /未證實的新模型/);
  assert.match(expanded, /openai\.com/);
  const expandedFinance = await getNewsSectionExpansion('更多財經', {
    getLatestReport: async () => report,
  });
  assert.match(expandedFinance, /接下來觀察/);
  const expandedInterviews = await getNewsSectionExpansion('更多訪談', {
    getLatestReport: async () => report,
  });
  assert.match(expandedInterviews, /黃仁勳談 AI 風險/);
  assert.match(expandedInterviews, /cna\.com\.tw/);

  const rssReport = buildRssDailyReport([
    rssItem('tech', 'AI RSS 新聞'),
    { ...rssItem('tech', '黃仁勳受訪談 AI 風險'), summary: '黃仁勳談到 AI 風險與企業責任。' },
    { ...rssItem('finance', '南亞科擴廠落腳屏東 劉建國批雲林縣府'), summary: '劉建國受訪談到科技產業。' },
    rssItem('finance', '保險商品新聞'),
    rssItem('finance', '台股半導體 RSS 新聞'),
    rssItem('taiwan', '台灣 RSS 新聞'),
    rssItem('tech', '超過時間窗口', 25),
  ], new Date('2026-07-29T00:00:00Z'));
  assert.equal(rssReport.source_mode, 'rss');
  assert.equal(rssReport.sections.ai.length, 1);
  assert.deepEqual(rssReport.sections.interviews.map(item => item.title), ['黃仁勳受訪談 AI 風險']);
  assert.equal(rssReport.rss_ai_updates.length, 0);
  assert.deepEqual(rssReport.sections.finance.map(item => item.title), ['台股半導體 RSS 新聞', '南亞科擴廠落腳屏東 劉建國批雲林縣府', '保險商品新聞']);
  assert.equal(rssReport.market_alert, null);
  assert.doesNotMatch(rssReport.main_message, /🚨/);
  assert.match(rssReport.main_message, /黃仁勳受訪談 AI 風險/);
  assert.doesNotMatch(rssReport.main_message, /台灣焦點/);
  const prioritizedFinance = buildRssDailyReport([
    { ...rssItem('finance', '台股寫新猷！投信瘋掃「這檔」', 1), source: '自由時報財經' },
    { ...rssItem('finance', '台股收盤上漲 200 點', 2), source: '中央社產經' },
    { ...rssItem('finance', '台積電公布最新營收', 3), source: '中央社產經' },
  ], new Date('2026-07-29T00:00:00Z'));
  assert.deepEqual(prioritizedFinance.sections.finance.map(item => item.title), [
    '台股收盤上漲 200 點', '台積電公布最新營收',
  ]);
  const releaseReport = buildRssDailyReport([
    rssItem('tech', '一般科技新聞'),
    { ...rssItem('tech', 'OpenAI launches GPT-6 Sol and Luna', 2), source: 'OpenAI' },
    { ...rssItem('tech', 'OpenAI releases GPT-6 Sol and Luna', 2), source: 'TechCrunch AI' },
    { ...rssItem('tech', 'Anthropic releases Claude Opus 5.5', 3), source: 'TechCrunch AI' },
    rssItem('tech', 'OpenAI releases an older model', 25),
  ], new Date('2026-07-29T00:00:00Z'));
  assert.deepEqual(releaseReport.rss_ai_updates.map(item => item.title), [
    'OpenAI launches GPT-6 Sol and Luna',
    'Anthropic releases Claude Opus 5.5',
  ]);
  assert.match(releaseReport.main_message, /AI 與科技新聞/);
  assert.match(releaseReport.main_message, /中文摘要暫時無法產生/);
  assert.doesNotMatch(releaseReport.main_message, /OpenAI launches GPT-6 Sol and Luna|Anthropic releases Claude Opus 5\.5/);
  assert.doesNotMatch(releaseReport.main_message, /OpenAI releases GPT-6 Sol and Luna/);
  assert.doesNotMatch(releaseReport.main_message, /OpenAI launches GPT-6 Sol and Luna摘要/);
  assert.ok(releaseReport.main_message.length <= 1500);
  assert.doesNotMatch(releaseReport.main_message, /來源：/);
  assert.doesNotMatch(releaseReport.main_message, /OpenAI releases an older model/);
  assert.deepEqual(buildTrendSignalWrites(releaseReport), []);
  const generalFinanceReport = buildRssDailyReport([
    rssItem('finance', '保險商品新聞'),
    rssItem('finance', 'Retail sales report'),
    rssItem('finance', 'Canada bank pledges funds for AI'),
    rssItem('finance', '輝達換房東 凱基人壽砸206億包棟'),
  ], new Date('2026-07-29T00:00:00Z'));
  assert.equal(generalFinanceReport.sections.finance.length, 3);
  assert.match(generalFinanceReport.main_message, /今日財經摘要/);
  const argonReport = buildRssDailyReport([
    rssItem('tech', 'Google釋出新AI模型Argon 開放訂閱用戶使用'),
    rssItem('tech', 'Gemini 4 Argon: Built to solve your hardest problems'),
    rssItem('tech', 'Google Play now lets anyone build private apps'),
  ], new Date('2026-07-29T00:00:00Z'));
  assert.deepEqual(argonReport.rss_ai_updates.map(item => item.title), [
    'Google釋出新AI模型Argon 開放訂閱用戶使用',
    'Gemini 4 Argon: Built to solve your hardest problems',
  ]);

  const curationItems = [
    rssItem('finance', '台股週一慘了？他剛買1張台積電好剉'),
    rssItem('finance', 'Fed holds rates steady'),
    rssItem('tech', 'Replit makes OpenAI its default over Anthropic'),
    rssItem('tech', 'Anthropic releases Claude Opus 5.5'),
  ];
  let curationPrompt = '';
  const curatedReport = await fetchDailyNewsReport({
    items: curationItems,
    now: new Date('2026-07-29T00:00:00Z'),
    generateRssCuration: async prompt => {
      curationPrompt = prompt;
      const idOf = title => JSON.parse(prompt.slice(prompt.lastIndexOf('\n[') + 1)).find(item => item.title === title).id;
      return JSON.stringify({
        finance: [{ id: idOf('Fed holds rates steady'), line: '聯準會維持利率不變，市場降息預期延後' }, { id: 999, line: '不存在' }],
        tech: [
          { id: idOf('Anthropic releases Claude Opus 5.5'), line: 'Anthropic 發布 Claude Opus 5.5' },
          { id: idOf('Replit makes OpenAI its default over Anthropic'), line: 'Replit 預設模型改用 OpenAI' },
          { id: idOf('Fed holds rates steady'), line: '分類錯誤應被忽略' },
        ],
      });
    },
  });
  assert.match(curationPrompt, /排除：標題黨/);
  assert.match(curatedReport.main_message, /• 聯準會維持利率不變，市場降息預期延後 \[原文\]\(<https:\/\/example\.com\/Fed/);
  assert.match(curatedReport.main_message, /🟡 Anthropic 發布 Claude Opus 5\.5/);
  assert.match(curatedReport.main_message, /🔹 Replit 預設模型改用 OpenAI/);
  assert.doesNotMatch(curatedReport.main_message, /台股週一慘了|Fed holds rates steady|不存在|分類錯誤/);
  assert.ok(curatedReport.main_message.length <= 1500);

  const fallbackReport = await fetchDailyNewsReport({
    items: curationItems,
    now: new Date('2026-07-29T00:00:00Z'),
    generateRssCuration: async () => 'not json',
    generateRssSummary: async () => 'not json',
  });
  assert.doesNotMatch(fallbackReport.main_message, /Fed holds rates steady|Replit makes|Anthropic releases/);
  assert.match(fallbackReport.main_message, /中文摘要暫時無法產生/);
  assert.match(fallbackReport.main_message, /台股週一慘了/);
  assert.match(fallbackReport.main_message, /\[原文\]/);

  const translatedFallback = await fetchDailyNewsReport({
    items: [rssItem('tech', 'Replit makes OpenAI its default over Anthropic')],
    now: new Date('2026-07-29T00:00:00Z'),
    generateRssCuration: async () => { throw new Error('503'); },
    generateRssSummary: async () => JSON.stringify({ summaries: ['Replit 將預設模型改為 OpenAI。'] }),
  });
  assert.match(translatedFallback.main_message, /Replit 將預設模型改為 OpenAI/);
  assert.doesNotMatch(translatedFallback.main_message, /Replit makes|中文摘要暫時無法產生/);
  const translatedExpansion = await getNewsSectionExpansion('更多 AI', {
    getLatestReport: async () => translatedFallback,
  });
  assert.match(translatedExpansion, /Replit 將預設模型改為 OpenAI/);
  assert.doesNotMatch(translatedExpansion, /Replit makes/);

  const englishResponse = await fetchDailyNewsReport({
    items: [rssItem('tech', 'Replit makes OpenAI its default over Anthropic')],
    now: new Date('2026-07-29T00:00:00Z'),
    generateRssCuration: async () => JSON.stringify({ tech: [{ id: 1, line: 'Replit switches to OpenAI.' }] }),
    generateRssSummary: async () => JSON.stringify({ summaries: ['Replit switches to OpenAI.'] }),
  });
  assert.match(englishResponse.main_message, /中文摘要暫時無法產生/);
  assert.doesNotMatch(englishResponse.main_message, /Replit switches|Replit makes/);
  const unavailableExpansion = await getNewsSectionExpansion('更多 AI', {
    getLatestReport: async () => englishResponse,
  });
  assert.match(unavailableExpansion, /中文摘要暫時無法產生/);
  assert.match(unavailableExpansion, /https:\/\/example\.com/);
  assert.doesNotMatch(unavailableExpansion, /Replit switches|Replit makes/);

  const writes = buildTrendSignalWrites(report);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].id.length, 32);
  const warningMessage = appendNewsStorageWarning('x'.repeat(1900));
  assert.ok(warningMessage.length <= 1500);
  assert.match(warningMessage, /趨勢紀錄未保存/);

  const signal = { topic_id: 'topic', title: '標題', summary: '摘要' };
  const firstMerge = mergeNewsTrendSignal({}, reportDate, signal);
  const sameDayMerge = mergeNewsTrendSignal(firstMerge, reportDate, signal);
  assert.equal(sameDayMerge.occurrence_count, 1);
  assert.deepEqual(sameDayMerge.seen_dates, [reportDate]);

  const weekly = await generateAiTrendWeeklyReport({
    reports: [report],
    generateReport: async () => ({ text: '🛰️ 本週變化\n\n🔧 Burnish 影響\n\n👀 下週追蹤' }),
  });
  assert.match(weekly, /\n\n/);

  const monthly = await generateMonthlyStackAudit({
    stack: { models: { search: 'gemini-2.5-flash' } },
    sources: [sources[0]],
    generateEvidence: async () => ({ text: '官方更新素材' }),
    generateAnalysis: async () => ({ text: '🔧 需要處理\n沒有\n\n🧪 值得測試\n固定題庫\n\n✅ 本月結論\n維持現況' }),
  });
  assert.match(monthly, /維持現況/);
  assert.match(monthly, /openai\.com/);

  console.log('news intelligence tests passed');
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
