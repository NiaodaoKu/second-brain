const assert = require('node:assert/strict');
const { generateWeeklyReport, isWeeklyReportRequest } = require('../index.js');

const now = new Date('2026-09-06T12:00:00+08:00');

function note(daysAgo, summary) {
  return {
    category: '其他',
    summary,
    created_at: new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
  };
}

async function run() {
  assert.equal(isWeeklyReportRequest('查看本週週摘要'), true);
  assert.equal(isWeeklyReportRequest('本週週報'), true);
  assert.equal(isWeeklyReportRequest('把這篇筆記存起來'), false);

  let generateCalls = 0;
  const insufficient = await generateWeeklyReport({
    now,
    notes: [note(1, 'English Practice')],
    generateReport: async () => {
      generateCalls += 1;
      return { text: '不應產生' };
    },
  });
  assert.equal(insufficient, null);
  assert.equal(generateCalls, 0);

  let prompt = '';
  const report = await generateWeeklyReport({
    now,
    notes: [note(1, 'English Practice'), note(2, '學習句型'), note(4, '記錄練習內容')],
    generateReport: async value => {
      prompt = value;
      return { text: '# 本週摘要\n\n## 重要主題\n英文學習' };
    },
  });
  assert.match(report, /本週摘要/);
  assert.match(prompt, /只使用提供的資料/);
  assert.match(prompt, /不要推測專注度/);

  const outsideWindow = await generateWeeklyReport({
    now,
    notes: [note(8, '舊筆記'), note(9, '舊筆記'), note(10, '舊筆記')],
    generateReport: async () => ({ text: '不應產生' }),
  });
  assert.equal(outsideWindow, null);

  console.log('weekly report tests passed');
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
