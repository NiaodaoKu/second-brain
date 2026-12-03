const assert = require('node:assert/strict');
const {
  isValidCategoryName,
  matchKnownCategory,
  resolveNoteCategory,
  acceptCategoryReview,
} = require('../index.js');

async function run() {
  const categories = ['資訊網路', 'AI相關', '其他'];
  assert.equal(isValidCategoryName('資訊網路'), true);
  assert.equal(isValidCategoryName('TCP超時重傳/EstimatedRTT'), false);
  assert.equal(matchKnownCategory('資訊 網路', categories), '資訊網路');
  assert.equal(await resolveNoteCategory('資訊網路', 'TCP 筆記', categories, () => {
    throw new Error('既有分類不應再次呼叫模型');
  }), '資訊網路');

  let reviewedPrompt = '';
  const reused = await resolveNoteCategory('電腦網路', 'TCP 筆記', categories, prompt => {
    reviewedPrompt = prompt;
    return { text: JSON.stringify({ category: '資訊網路', create_new: false }) };
  });
  assert.equal(reused, '資訊網路');
  assert.match(reviewedPrompt, /既有分類：資訊網路、AI相關、其他/);

  assert.equal(acceptCategoryReview({ category: '資料庫', create_new: true }, categories), '資料庫');
  assert.equal(acceptCategoryReview({ category: '資訊 網路', create_new: true }, categories), '資訊網路');
  assert.throws(() => acceptCategoryReview({ category: '資料庫', create_new: false }, categories));
  assert.throws(() => acceptCategoryReview({ category: '單篇TCP逾時重傳公式解析與範例筆記', create_new: true }, categories));
  assert.equal(await resolveNoteCategory('其他', '關聯式資料庫正規化', categories, () => ({
    text: JSON.stringify({ category: '資料庫', create_new: true }),
  })), '資料庫');

  console.log('note category tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
