const assert = require('node:assert/strict');
const { isDetailedBrainQuery, formatDetailedBrainNotes } = require('../index.js');

assert.equal(isDetailedBrainQuery('庫克山'), false);
assert.equal(isDetailedBrainQuery('詳細列出庫克山的所有資訊'), true);
assert.equal(isDetailedBrainQuery('顯示完整內容'), true);

const result = formatDetailedBrainNotes([
  {
    id: 'note-1',
    category: '旅遊',
    summary: '庫克山',
    content: '完整筆記內容',
    message_url: 'https://example.com/note-1',
  },
  {
    id: 'note-2',
    category: '交通',
    summary: '租車',
    content: '租車資訊',
    message_url: null,
  },
]);

assert.equal(result, `## 庫克山
類別：旅遊
內容：
完整筆記內容
網址：https://example.com/note-1
ID：note-1
---
## 租車
類別：交通
內容：
租車資訊
網址：無
ID：note-2`);

console.log('brain query format tests passed');
