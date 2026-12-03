const assert = require('node:assert/strict');
const {
  getRecentSavedNoteIdForFollowUp,
  getRecentAttachmentNoteIdForFollowUp,
  getCategoryOnlyEdit,
  getCategoryOnlyContent,
} = require('../index.js');

assert.equal(getCategoryOnlyEdit('這個分類是資訊網路'), '資訊網路');
assert.equal(getCategoryOnlyEdit('不是這樣，是其他那裡改成資訊網路，不用再裡面弄一個分類'), '資訊網路');
assert.equal(getCategoryOnlyEdit('把分類改成資訊網路，內容加上一段備註'), null);
assert.equal(getCategoryOnlyEdit('把分類改成資訊網路', [{ url: 'image' }]), null);
assert.equal(getCategoryOnlyEdit('把分類改成財務報表'), '財務報表');
assert.equal(getCategoryOnlyContent({
  summary: 'TCP超時重傳計算機制解析',
  content: '【分類】：資訊網路\n【標題】：TCP超時重傳計算機制解析\n【內容】：\n\n一、指數加權移動平均',
}), '一、指數加權移動平均');
assert.equal(getCategoryOnlyContent({ summary: 'TCP', content: '原本的筆記內容' }), '原本的筆記內容');
assert.equal(getCategoryOnlyContent({
  summary: 'TCP',
  content: '【分類】：其他\n【標題】：TCP\n【內容】：\n原本的筆記內容',
}), '原本的筆記內容');

const now = Date.now();
const context = {
  noteId: 'note-123',
  channelId: 'channel-456',
  savedAt: now - 60_000,
};

assert.equal(
  getRecentSavedNoteIdForFollowUp('補充 二日交通+雪票不含雪具NT$10,860', context, 'channel-456', now),
  'note-123'
);
assert.equal(
  getRecentSavedNoteIdForFollowUp('更正：三日交通+雪票含雪具NT$13,938', context, 'channel-456', now),
  'note-123'
);
assert.equal(
  getRecentSavedNoteIdForFollowUp('補充品清單', context, 'channel-456', now),
  null
);
assert.equal(
  getRecentSavedNoteIdForFollowUp('補充 二日交通', context, 'other-channel', now),
  null
);
assert.equal(
  getRecentSavedNoteIdForFollowUp(
    '補充 二日交通',
    { ...context, savedAt: now - 11 * 60_000 },
    'channel-456',
    now
  ),
  null
);

const attachmentContext = {
  ...context,
  attachmentCount: 2,
};

assert.equal(
  getRecentAttachmentNoteIdForFollowUp('這兩個是紐西蘭的行程表', attachmentContext, 'channel-456', now),
  'note-123'
);
assert.equal(
  getRecentAttachmentNoteIdForFollowUp('這兩份文件都是行程表', attachmentContext, 'channel-456', now),
  'note-123'
);
assert.equal(
  getRecentAttachmentNoteIdForFollowUp('這個方法是新的', attachmentContext, 'channel-456', now),
  null
);
assert.equal(
  getRecentAttachmentNoteIdForFollowUp('這兩個是紐西蘭的行程表', context, 'channel-456', now),
  null
);
assert.equal(
  getRecentAttachmentNoteIdForFollowUp('這兩個是紐西蘭的行程表', attachmentContext, 'other-channel', now),
  null
);

console.log('note follow-up tests passed');
