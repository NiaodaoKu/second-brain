const assert = require('node:assert/strict');
const {
  expandShortNote,
  fetchDailyNews,
  fetchNewsFeedItems,
  filterRecentNewsItems,
  searchNewsDetail,
} = require('../index.js');

const now = new Date('2026-07-04T00:00:00Z');

function newsItem(section, title, hoursAgo = 1) {
  return {
    section,
    source: '測試來源',
    title,
    summary: `${title} 摘要`,
    link: `https://example.com/${encodeURIComponent(title)}`,
    publishedAt: new Date(now.getTime() - hoursAgo * 60 * 60 * 1000),
  };
}

function rssResponse(xml) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/rss+xml' },
    text: async () => xml,
  };
}

function buildRss(title, pubDate = now.toUTCString()) {
  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0">
  <channel>
    <title>Test Feed</title>
    <item>
      <title>${title}</title>
      <link>https://example.com/${encodeURIComponent(title)}</link>
      <description>${title} description</description>
      <pubDate>${pubDate}</pubDate>
    </item>
  </channel>
</rss>`;
}

async function run() {
  const recent = filterRecentNewsItems([
    newsItem('tech', '新 AI 模型發布', 2),
    newsItem('finance', '舊金融新聞', 25),
    { ...newsItem('taiwan', '沒有日期'), publishedAt: null },
  ], now);
  assert.deepEqual(recent.map(i => i.title), ['新 AI 模型發布']);

  const fallbackNews = await fetchDailyNews({
    now,
    generateDailyNews: async () => {
      throw new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}');
    },
    items: [
      newsItem('tech', 'AI 晶片新進展'),
      newsItem('tech', '馬斯克受訪談未來 20 年的 AI 趨勢'),
      newsItem('finance', '科技股帶動市場上漲'),
      newsItem('taiwan', '台灣本地重要事件'),
    ],
  });
  assert.match(fallbackNews, /AI 與科技新聞[\s\S]*AI 晶片新進展/);
  assert.match(fallbackNews, /今日財經摘要/);
  assert.match(fallbackNews, /科技人物訪談/);
  assert.doesNotMatch(fallbackNews, /台灣焦點/);
  assert.match(fallbackNews, /更多 AI/);
  assert.doesNotMatch(fallbackNews, /UNAVAILABLE|code":503/);

  const yahooSkipped = await fetchNewsFeedItems({
    now,
    feeds: [{ section: 'finance', source: 'Yahoo Finance', url: 'https://finance.yahoo.com/news/rssindex', optional: true }],
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/html' },
      text: async () => '<html>not rss</html>',
    }),
  });
  assert.equal(yahooSkipped.length, 0);

  const marketWatchOptional = await fetchNewsFeedItems({
    now,
    feeds: [
      { section: 'tech', source: 'Tech Feed', url: 'https://example.com/tech.xml' },
      { section: 'finance', source: 'MarketWatch', url: 'https://marketwatch.example/rss.xml', optional: true },
    ],
    fetchImpl: async (url) => {
      if (url.includes('marketwatch')) throw new Error('blocked');
      return rssResponse(buildRss('可用科技新聞'));
    },
  });
  assert.equal(marketWatchOptional.length, 1);
  assert.equal(marketWatchOptional[0].title, '可用科技新聞');

  const expanded = await expandShortNote('OpenAI', false, {
    generateExpansion: async () => {
      throw new Error('503 high demand');
    },
  });
  assert.equal(expanded, '');

  const detail = await searchNewsDetail('AI 晶片新進展', {
    now,
    generateSearch: async () => {
      throw new Error('503 high demand');
    },
    items: [newsItem('tech', 'AI 晶片新進展')],
  });
  assert.match(detail, /AI 晶片新進展/);
  assert.doesNotMatch(detail, /503|high demand/);

  const interviewDetail = await searchNewsDetail('黃仁勳談 AI 風險', {
    sourceUrl: 'https://example.com/interview',
    generateSearch: async prompt => {
      assert.match(prompt, /受訪者實際談了什麼/);
      assert.match(prompt, /https:\/\/example\.com\/interview/);
      return { text: '黃仁勳受訪時談到 AI 風險。' };
    },
  });
  assert.match(interviewDetail, /播報來源：https:\/\/example\.com\/interview/);
  const cachedInterview = await searchNewsDetail('黃仁勳談 AI 風險', {
    sourceUrl: 'https://example.com/interview',
    fallbackSummary: '黃仁勳說明 AI 風險。',
    generateSearch: async () => { throw new Error('503 high demand'); },
  });
  assert.match(cachedInterview, /已保存的播報摘要：黃仁勳說明 AI 風險/);
  assert.match(cachedInterview, /https:\/\/example\.com\/interview/);

  console.log('news fallback tests passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
