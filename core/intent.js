function normalizeIntent(raw) {
  if (!raw || typeof raw.action !== 'string' || !raw.action) {
    return { ok: false, error: 'classification_failed' };
  }
  return { ok: true, action: raw.action, confidence: raw.confidence, needs_expansion: raw.needs_expansion || false };
}

const INTENT_SCHEMA = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [
        "SAVE_NOTE", "EDIT_NOTE", "DELETE_NOTE", "REMINDER", "CANCEL_REMINDER",
        "QUERY_BRAIN", "ADD_CALENDAR", "QUERY_CALENDAR", "QUERY_EMAIL",
        "SUMMARIZE_EMAIL", "QUERY_NEWS", "UNKNOWN"
      ]
    },
    confidence: { type: "number" },
    needs_expansion: { type: "boolean" }
  },
  required: ["action", "confidence", "needs_expansion"]
};

const DEFAULT_RETRY = { retries: 5, delayMs: 4000, timeoutMs: 20000 };

function buildIntentPrompt({ text, historyContext = '', hasAttachments = false, contextHint = '' }) {
  return `你是一個超級智慧路由助理。請根據使用者最新的一句話，以及過去幾則對話紀錄，判定使用者的「意圖」。
${contextHint}
【對話紀錄】(由舊到新，包含使用者與助理的對話，僅供參考)
${historyContext}

【使用者最新輸入】
${text}
【包含附件/圖片】: ${hasAttachments ? '是' : '否'}

核心判定原則：核心問題是「使用者在陳述一件事實/新資訊」還是「在對一筆已存在的筆記/提醒下指令」。前者一律為儲存筆記 SAVE_NOTE，後者才考慮編輯 EDIT_NOTE/刪除 DELETE_NOTE/取消提醒 CANCEL_REMINDER。
例外：陳述一件「未來某個日期或時間才會發生」的行程、活動或截止日（例如「11/21 某某校慶」、「下週三交報告」），即使沒說「提醒我」也判定為 REMINDER；已經發生的事仍是 SAVE_NOTE。

各個意圖的定義與用途說明：
- SAVE_NOTE: 記錄或保存新的資訊（例如隨手記下的知識、網址、想法、備忘錄、圖片、或者只是單純想記錄的事實狀態陳述與生活事件）。
- QUERY_BRAIN: 查詢個人大腦或對之前的內容發問（例如提問、要求詳細展開說明某個先前記錄過的項目）。
- REMINDER: 要求系統在未來某個時間提醒自己（例如「提醒我...」）。
- CANCEL_REMINDER: 要求取消已經設定好的未來提醒事項（例如「取消剛才的提醒」、「不用提醒我了」）。
- DELETE_NOTE: 要求將整筆筆記或整個資料記錄從個人大腦中完全刪除（例如「刪除這篇筆記」、「把這個備忘錄刪掉」）。
- EDIT_NOTE: 要求修改、編輯、更新、微調已存筆記的內容，或刪除/移除筆記內的特定部分內容/特定圖片（例如「移除筆記中的最後一張圖片」、「刪除筆記裡的某段話」）。
- ADD_CALENDAR: 要求在 Google 行事曆中新增行程。
- QUERY_CALENDAR: 查詢 Google 行事曆上的排程.
- QUERY_EMAIL: 查看或查詢學校信箱中的郵件。個人 Gmail 功能已移除。
- SUMMARIZE_EMAIL: 要求 AI 讀取並摘要學校信件，或詢問信件中的日期、截止時間與具體內容。
- QUERY_NEWS: 查詢或要求說明每日播報的新聞內容。
- UNKNOWN: 閒聊或無意義訊息。

範例對照：
1. 輸入:「租車取消成功頁面」
   → action: SAVE_NOTE (陳述一個已發生的事實/狀態，沒有要求對任何筆記或提醒採取動作)
2. 輸入:「把剛剛那筆租車紀錄取消掉」
   → action: DELETE_NOTE (明確指向一筆既有筆記，並要求移除)
3. 輸入:「明天的牙醫提醒先取消」
   → action: CANCEL_REMINDER (明確指向一個未來提醒，並要求取消)
4. 輸入:「編輯記憶:把剛剛那筆改成已續約」
   → action: EDIT_NOTE (明確指向既有筆記，並要求修改內容)
5. 輸入:「合約已經續約完成」
   → action: SAVE_NOTE (單純陳述新狀態，即使語意上跟前一則筆記相關，使用者沒有要求修改舊筆記)
6. 輸入:「大腦記住這份修改好的檔案」
   → action: SAVE_NOTE (使用者是希望保存這份新的檔案，而非要求修改資料庫中既有的筆記)
7. 輸入:「移除最後一張圖片(單獨拍攝主機的)」
   → action: EDIT_NOTE (因為只是要求刪除/移除筆記內的特定圖片，而非完全刪除整筆筆記)
8. 輸入:「最後一張單獨拍主機的刪除好了」
   → action: EDIT_NOTE (同上，要求修改/微調既有筆記的內容)
9. 輸入:「11/21誠正國中校慶」
   → action: REMINDER (未來日期的活動，即使沒說「提醒我」也要設提醒)
10. 輸入:「今天去參加了誠正國中校慶」
   → action: SAVE_NOTE (已經發生的生活事件)
11. 輸入:「把 11/21 校慶加到行事曆」
   → action: ADD_CALENDAR (明確要求加進行事曆)

請判斷這則訊息的意圖，嚴格只回傳 JSON (不要 markdown)。`;
}

async function classifyIntent({ gemini, text, historyContext = '', hasAttachments = false, contextHint = '', retry = DEFAULT_RETRY, model = 'gemini-3.5-flash-lite' }) {
  try {
    const prompt = buildIntentPrompt({ text, historyContext, hasAttachments, contextHint });
    const response = await gemini({
      model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: INTENT_SCHEMA,
        temperature: 0.1
      }
    }, retry.retries, retry.delayMs, retry.timeoutMs);
    return normalizeIntent(JSON.parse(response.text.trim()));
  } catch (err) {
    console.error('意圖解析失敗:', err);
    return { ok: false, error: 'classification_failed' };
  }
}

// 只有指代詞與語助詞、沒有任何具體內容（例如「那個…上次說的那個」），交給使用者選擇而不是讓 AI 猜
const VAGUE_WORDS = /那個|這個|那些|這些|那件事|這件事|上次|剛剛|剛才|之前|說的|講的|提到的|就是|那|這|它|的|嗯|呃|啊|欸|喔|吧|呢/g;
function isVagueReference(text) {
  const rest = String(text || '').replace(VAGUE_WORDS, '').replace(/[\s\p{P}\p{S}]/gu, '');
  return String(text || '').trim().length > 0 && rest.length === 0;
}

module.exports = { normalizeIntent, INTENT_SCHEMA, buildIntentPrompt, classifyIntent, isVagueReference };
