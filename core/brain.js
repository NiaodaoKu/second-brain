const DEFAULT_RETRY = { retries: 5, delayMs: 4000, timeoutMs: 20000 };
const NOT_FOUND_REPLY = "🧠 **大腦中沒有這個紀錄喔。**";

function uniq(values) {
  return [...new Set((values || []).filter(Boolean))];
}

function isDetailedBrainQuery(messageContent) {
  return /詳細列出|完整內容|列出所有詳細內容|所有資訊/.test(messageContent || '');
}

function formatDetailedBrainNotes(notes) {
  return notes.map(note => `## ${note.summary || '無標題'}
類別：${note.category || '未分類'}
內容：
${note.content || ''}
網址：${note.message_url || '無'}
ID：${note.id}`).join('\n---\n');
}

function buildBrainPrompt({ notes, question, historyLines = [], candidateSet = new Set(), candidateOnly = false, detailed }) {
  const candidateHint = candidateSet.size > 0
    ? candidateOnly
      ? '【注意】以下知識庫只包含概念索引預選出的候選原始筆記；如果候選筆記中沒有相關資訊，請回傳 NOT_FOUND，系統會再改用全量原始筆記查詢。\n'
      : '【注意】概念索引已將知識庫前方若干筆標記為優先候選；請優先檢查候選筆記，但如果候選不符合，仍要繼續檢查後面的原始筆記，不要因候選限制答案。\n'
    : '';

  const notesList = notes
    .map((n, i) => `[${i + 1}]${candidateSet.has(n.id) ? ' 候選' : ''} ID:${n.id} | 類別:${n.category} | 標題:${n.summary} | 內容:${n.content} | 網址:${n.message_url || '無'}`)
    .join('\n');

  const responseFormat = detailed
    ? `這是詳細查詢。只判斷所有符合的筆記，完整列出 referencedNoteIds，不要生成或改寫 reply 內容。
嚴格只回傳 JSON：
{
  "found": true/false,
  "referencedNoteIds": ["所有符合的筆記 ID"]
}`
    : `請回傳 JSON 格式，嚴格只回傳 JSON (不要 markdown)：
{
  "found": true/false,
  "reply": "回答的完整內容",
  "referencedNoteIds": ["你在知識庫中參考並回答的所有筆記 ID 列表"]
}`;

  return `你是一個個人的「第二大腦」檢索助理。
請根據使用者的問題，從以下【知識庫】中找出關聯的筆記並回答。
${candidateHint}

【知識庫】
${notesList}

【近期對話記憶】(提供上下文，判斷使用者是否在追問)
${historyLines.map(h => `${h.role === 'user' ? 'User' : 'Bot'}: ${h.content}`).join('\n')}

【使用者問題】
${question}

回答要求（極度嚴格，違者重罰）：
1. 絕對禁止任何開場白（例如「好的」）或結語。
2. 絕對客觀，禁止廢話。
3. 【精準判斷展開時機】：
   - 【普通查詢】：當使用者進行一般查詢、廣泛查詢、或只輸入一個主題/地名/關鍵字（例如「庫克山」、「基督城」、「租車」）且未要求詳細內容時，請在 reply 中給出「精簡摘要或極簡條列式清單」（每個項目只給一行精簡摘要，且【不要】附上連結、ID 或完整原文）。
   - 【詳細查詢】：只有當使用者明確要求「詳細列出」、「完整內容」、「將每一點詳細列出」、「列出所有詳細內容」、「所有資訊」時，才進入詳細查詢。詳細查詢由系統依 referencedNoteIds 在本地完整渲染，你只需要找出所有符合的筆記 ID，禁止遺漏。
   - 【單一查詢】：當使用者指定查詢「單一特定項目」但沒有明確要求詳細/完整/所有資訊時，請只回答該項目的精簡摘要，不要輸出完整原文、網址、ID 或上述詳細格式。
4. 【網址強制保留規則】（最優先）：當你被要求「詳細展開」或「詳細查詢」某個項目時，只要原始資料中包含網址 (URL)、參考連結或圖片連結，【絕對不能省略】，務必連同網址一起原封不動輸出在 reply 中！
5. 【智慧合併同類項】：在【普通查詢】時，多筆同主題的內容可以自動融合成一個項目呈現以節省版面。但在【詳細查詢】時，**嚴禁合併**，必須將每一筆匹配的筆記逐筆獨立完整輸出。
6. 【圖片顯示規則】：只要知識庫中有圖片網址（通常以 ![image](url) 形式存在），且使用者要求看圖片或正在詳細展開該項目，就務必在 reply 結尾直接給出圖片的「原始網址 (URL)」。絕對不要包裝成文字超連結（例如 [圖片](url) 是錯的），必須直接輸出純網址。
7. 只能使用【知識庫】中的資訊來回答！如果完全沒有相關資訊，請將 found 設為 false；普通查詢將 reply 設為 "NOT_FOUND"，詳細查詢將 referencedNoteIds 設為空陣列。
8. 【上下文指代與省略解析（極度重要）】：仔細閱讀【近期對話記憶】。如果使用者的問題包含指代詞（例如「它」、「這個」、「那邊」）或省略了主語/賓語（例如前一句在討論特定話題 A，後一句接著問「給我預訂資訊」、「在哪裡」、「多少錢」），此時的請求應視為針對該特定主題 A 的延伸追問，你應當只回答與主題 A 相關的特定筆記（例如庫克山直升機/冰川健行預訂），絕對不能將其當作一般的廣泛查詢而列出其他無關的主題（如租車、賞鯨、住宿等）。

${responseFormat}`;
}

async function queryBrain({ gemini, notes, question, history = [], candidateNoteIds = [], candidateOnly = false, retry = DEFAULT_RETRY, model = 'gemini-3.5-flash-lite' }) {
  if (notes.length === 0) return { reply: "🧠 大腦中目前沒有任何紀錄喔。", found: false, referencedNoteIds: [] };

  const candidateSet = new Set(Array.isArray(candidateNoteIds) ? candidateNoteIds : []);
  const onlyCandidates = Boolean(candidateOnly) && candidateSet.size > 0;
  const candidateNotes = candidateSet.size > 0 ? notes.filter(n => candidateSet.has(n.id)) : [];
  const finalNotesForQuery = candidateSet.size > 0
    ? onlyCandidates
      ? candidateNotes
      : [
          ...candidateNotes,
          ...notes.filter(n => !candidateSet.has(n.id)),
        ]
    : notes;

  const detailedQuery = isDetailedBrainQuery(question);
  const prompt = buildBrainPrompt({
    notes: finalNotesForQuery, question, historyLines: history, candidateSet, candidateOnly: onlyCandidates, detailed: detailedQuery,
  });

  try {
    const response = await gemini({
      model,
      contents: prompt,
    }, retry.retries, retry.delayMs, retry.timeoutMs);

    let parsed;
    try {
      const match = response.text.match(/\{[\s\S]*\}/);
      const jsonStr = match ? match[0] : response.text;
      parsed = JSON.parse(jsonStr);
    } catch (e) {
      console.warn('解析 querySecondBrain JSON 失敗，回退至純文字處理:', e.message);
      if (detailedQuery) {
        return { found: false, reply: NOT_FOUND_REPLY, referencedNoteIds: [] };
      }
      const text = response.text.trim();
      if (text === 'NOT_FOUND') {
        return { found: false, reply: NOT_FOUND_REPLY, referencedNoteIds: [] };
      }
      return { found: true, reply: text, referencedNoteIds: [] };
    }

    if (detailedQuery) {
      const noteById = new Map(finalNotesForQuery.map(note => [note.id, note]));
      const referencedNoteIds = Array.isArray(parsed?.referencedNoteIds) ? parsed.referencedNoteIds : [];
      const matchedNotes = uniq(referencedNoteIds)
        .map(id => noteById.get(id))
        .filter(Boolean);
      if (!parsed?.found || matchedNotes.length === 0) {
        return { found: false, reply: NOT_FOUND_REPLY, referencedNoteIds: [] };
      }
      return {
        found: true,
        reply: formatDetailedBrainNotes(matchedNotes),
        referencedNoteIds: matchedNotes.map(note => note.id)
      };
    }

    if (!parsed.found || parsed.reply === 'NOT_FOUND') {
      return { found: false, reply: NOT_FOUND_REPLY, referencedNoteIds: [] };
    }

    return {
      found: true,
      reply: parsed.reply,
      referencedNoteIds: uniq(Array.isArray(parsed.referencedNoteIds) ? parsed.referencedNoteIds : [])
        .filter(id => finalNotesForQuery.some(note => note.id === id))
    };
  } catch (err) {
    console.error('查詢失敗:', err);
    return { found: false, reply: "🧠 查詢時發生錯誤。", referencedNoteIds: [], error: 'query_failed' };
  }
}

module.exports = { isDetailedBrainQuery, formatDetailedBrainNotes, buildBrainPrompt, queryBrain };
