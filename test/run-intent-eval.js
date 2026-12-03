require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { analyzeIntent } = require('../index.js');

// Constants used for generating context hints
const CALENDAR_CHANNEL_ID = '1515575242234265620';
const EMAIL_CHANNEL_ID = '1515575083601494016';
const QUERY_CHANNEL_ID = '1515562502795034675';
const SAVE_NOTE_CHANNEL_ID = '1515573854980935851';

function getContextHint(channel) {
  switch (channel) {
    case 'calendar':
      return '【重要提示】使用者正在「行事曆專屬頻道」發言，請優先將意圖判定為 ADD_CALENDAR 或 QUERY_CALENDAR。如果是陳述句（例如「明天下午兩點吃火鍋」），請視為 ADD_CALENDAR。\n';
    case 'email':
      return '【重要提示】使用者正在「學校信箱專屬頻道」發言，請優先將意圖判定為 QUERY_EMAIL 或 SUMMARIZE_EMAIL。\n';
    case 'query':
      return '【重要提示】使用者目前在「專屬查詢頻道」中對話，此頻道不支援錄入筆記 (SAVE_NOTE)，主要用於查詢、編輯或刪除筆記。\n';
    case 'save_note':
      return '【重要提示】使用者目前在「專屬筆記錄入頻道」中對話，此頻道不支援查詢大腦 (QUERY_BRAIN)，主要用於錄入、編輯或刪除筆記。\n';
    case 'default':
    default:
      return '【重要提示】使用者正在第二大腦頻道自然對話。請依語意判斷：要記住就 SAVE_NOTE；要查資料就 QUERY_BRAIN；要修改就 EDIT_NOTE；要刪除就 DELETE_NOTE。不要因為頻道固定而強制單一意圖。\n';
  }
}

async function run() {
  const casesPath = path.join(__dirname, 'intent-eval.json');
  const testCases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));

  console.log(`🚀 Starting Intent Classification Evaluation...`);
  console.log(`📊 Total cases: ${testCases.length}`);
  console.log(`--------------------------------------------------------------------------------`);

  let knownPass = 0;
  let knownTotal = 0;
  let newPass = 0;
  let newTotal = 0;

  const results = [];

  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    const contextHint = getContextHint(tc.channel);
    
    // Simulate user id 'test_user', hasAttachments = false
    const intent = await analyzeIntent('test_user', tc.input, false, contextHint);
    
    const isPass = intent.action === tc.expected;
    const logPrefix = isPass ? '✅ [PASS]' : '❌ [FAIL]';
    
    console.log(`${logPrefix} Input: "${tc.input}" | Expected: ${tc.expected} | Actual: ${intent.action} (Confidence: ${intent.confidence}) [Channel: ${tc.channel}, Known: ${tc.known}]`);
    
    if (tc.known) {
      knownTotal++;
      if (isPass) knownPass++;
    } else {
      newTotal++;
      if (isPass) newPass++;
    }
    
    results.push({
      input: tc.input,
      expected: tc.expected,
      actual: intent.action,
      confidence: intent.confidence,
      known: tc.known,
      isPass
    });
  }

  const knownAccuracy = knownTotal > 0 ? (knownPass / knownTotal) * 100 : 100;
  const newAccuracy = newTotal > 0 ? (newPass / newTotal) * 100 : 100;
  const overallAccuracy = (knownPass + newPass) / (knownTotal + newTotal) * 100;

  console.log(`--------------------------------------------------------------------------------`);
  console.log(`📊 Evaluation Results:`);
  console.log(`🔹 Known Cases (Edge Cases): ${knownPass}/${knownTotal} (${knownAccuracy.toFixed(2)}%) - Target: 100%`);
  console.log(`🔹 New Cases: ${newPass}/${newTotal} (${newAccuracy.toFixed(2)}%) - Target: >= 85%`);
  console.log(`🔸 Overall Accuracy: ${overallAccuracy.toFixed(2)}%`);

  let success = true;
  if (knownAccuracy < 100) {
    console.error(`❌ FAIL: Known cases accuracy is ${knownAccuracy.toFixed(2)}% (Target: 100%)`);
    success = false;
  }
  if (newAccuracy < 85) {
    console.error(`❌ FAIL: New cases accuracy is ${newAccuracy.toFixed(2)}% (Target: >= 85%)`);
    success = false;
  }

  if (success) {
    console.log(`\n🎉 SUCCESS: All intent accuracy thresholds are met!`);
    process.exit(0);
  } else {
    console.error(`\n🔴 FAILED: Intent accuracy thresholds are not met.`);
    process.exit(1);
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
