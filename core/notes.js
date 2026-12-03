async function getUserNotes({ getNotesByUser }, userId, { limit = 500 } = {}) {
  if (!userId) throw new Error('userId is required');
  return getNotesByUser(userId, limit);
}

const DEFAULT_RETRY = { retries: 5, delayMs: 4000, timeoutMs: 20000 };
const ORGANIZE_MODEL = 'gemini-3.1-flash-lite';

function isValidCategoryName(name) {
  return typeof name === 'string' && /^[\p{L}\p{N} ]{2,16}$/u.test(name.trim());
}
function matchKnownCategory(name, categories) {
  const key = String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  return categories.find(category => category.normalize('NFKC').replace(/\s+/g, '').toLowerCase() === key) || null;
}

const MAX_TAGS = 3;
const MAX_KNOWN_TAGS = 80;
function isValidTagName(name) {
  return typeof name === 'string' && /^[\p{L}\p{N} ]{1,16}$/u.test(name.trim());
}
function normalizeTags(raw, { first = null, known = [] } = {}) {
  const result = [];
  const keys = new Set();
  for (const item of [first, ...(Array.isArray(raw) ? raw : [])]) {
    if (result.length >= MAX_TAGS) break;
    if (typeof item !== 'string') continue;
    const tag = matchKnownCategory(item, known) || (isValidTagName(item) ? item.trim() : null);
    if (!tag) continue;
    const key = tag.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    if (keys.has(key)) continue;
    keys.add(key);
    result.push(tag);
  }
  return result;
}

async function resolveNoteCategory({ candidate, noteContent, categories, generate }) {
  const existing = matchKnownCategory(candidate, categories);
  if (existing && existing !== '其他') return existing;

  const prompt = `請為這筆筆記確認最合適的分類。先找既有分類；只有全都不適合時，才建立可供多篇筆記重複使用的廣泛新分類。近義名稱必須沿用既有分類，不要把單篇筆記的標題或技術細節當分類。「其他」只用於沒有可重複使用主題的零散內容。

既有分類：${categories.join('、')}
初步分類：${candidate || '未判定'}
筆記內容：${String(noteContent).slice(0, 3000)}

只回傳 JSON：{"category":"既有分類或新分類名稱","create_new":true或false}`;
  const response = await generate(prompt);
  const match = response.text.match(/\{[\s\S]*\}/);
  const result = JSON.parse(match ? match[0] : response.text);
  return acceptCategoryReview(result, categories);
}
function acceptCategoryReview(result, categories) {
  const known = matchKnownCategory(result.category, categories);
  if (known) return known;
  if (result.create_new === true && isValidCategoryName(result.category)) return result.category.trim();
  throw new Error('無法確認合適的筆記分類');
}

function buildOrganizePrompt({ originalContent, categories, tags = [], metadataText = '', attachmentContext = '' }) {
  return `你是一個專業的「第二大腦」知識管理助理。請仔細閱讀使用者提供的長短內容、網址資訊、圖片或附件文件，進行精準分類與排版整理。

既有類別（優先沿用）：
${categories.map(c => `- ${c}`).join('\n')}

若內容屬於既有類別，必須使用完全相同的名稱。只有沒有合適類別時才提出新的、可重複使用的廣泛類別；不可用單篇筆記的標題或細節當類別，也不可為近義詞另建類別。「其他」只適用於沒有明確主題的零散內容。

另外給 1 到 3 個主題標籤，第一個必須與類別相同，其餘描述筆記涵蓋的其他主題。既有標籤（優先沿用，近義詞用既有名稱）：${tags.length ? tags.slice(0, MAX_KNOWN_TAGS).join('、') : '無'}
標籤要能被多篇筆記重複使用，每個 16 字以內，不可用單篇標題或細節。

原始訊息：「${originalContent}」${metadataText}${attachmentContext}

回覆要求（嚴格遵守，違者重罰）：
1. 嚴格按照 JSON 格式回傳，不要加 markdown 標籤，只要 JSON 字串。
2. 【整理規則】：
   - 只能整理使用者實際提供的資訊，禁止補充、推測或延伸原文沒有提到的背景、目的、注意事項或其他知識。
   - ⚠️ 如果使用者提供的是「一段 Prompt（提示詞）」、「程式碼」、「系統設定」或「個人規定」，請務必在 "organized_content" 中【一字不漏地完整保留】使用者的原始文字，絕對不要擅自條列化或用自己的話重寫！
   - ⚠️ 如果是信件、訂單、行程表或票券，務必「完整保留」：行程名稱、日期、時間、地點、交通、住宿、憑證號碼等關鍵細節。
   - 如果同時提供多個附件，必須把它們視為同一組資料交叉整理，不可忽略其中任何一份。
   - 其他一般內容（如文章、閒聊、網頁），請使用「條列式」整理出核心論點與重點資訊。
3. 絕對客觀呈現資訊，禁止自我發揮推測使用者的心理狀態（例如「看起來您對...有興趣」）。
4. 絕對禁止任何開場白或結語廢話。

{
  "category": "最合適的類別",
  "tags": ["與類別相同的標籤", "其他主題標籤（可省略）"],
  "title": "15字以內能明確代表內容的標題",
  "organized_content": "在此條列式輸出整理後的完整重點內容，確保不漏掉任何關鍵細節。如果有圖片或文件附件，整合其實際內容。"
}`;
}

function parseJsonObject(text) {
  const match = text.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : text);
}

function appendSourceLinks(content, originalContent) {
  const originalUrls = originalContent.match(/https?:\/\/[^\s]+/g);
  if (!originalUrls) return content;
  return content + `\n\n**🔗 參考連結：**\n${originalUrls.join('\n')}`;
}

async function organizeTextNote({ gemini, text, categories, tags: knownTags = [], metadataText = '', attachment = null, retry = DEFAULT_RETRY, model = ORGANIZE_MODEL, reviewCategory = true }) {
  const attachmentContext = attachment?.name ? `\n附件檔名：${attachment.name}` : '';
  const prompt = buildOrganizePrompt({ originalContent: text, categories, tags: knownTags, metadataText, attachmentContext });
  const contents = attachment ? [prompt, { inlineData: { data: attachment.data, mimeType: attachment.mimeType } }] : [prompt];
  const response = await gemini({ model, contents }, retry.retries, retry.delayMs, retry.timeoutMs);
  const parsed = parseJsonObject(response.text);
  const category = reviewCategory
    ? await resolveNoteCategory({
      candidate: parsed.category,
      noteContent: parsed.organized_content || text,
      categories,
      generate: p => gemini({ model, contents: p }, retry.retries, retry.delayMs, retry.timeoutMs),
    })
    : matchKnownCategory(parsed.category, categories)
      || (isValidCategoryName(parsed.category) ? parsed.category.trim() : '其他');
  const content = appendSourceLinks(parsed.organized_content || text, text);
  return {
    category,
    isNewCategory: !matchKnownCategory(category, categories),
    tags: normalizeTags(parsed.tags, { first: category, known: [...categories, ...knownTags] }),
    summary: parsed.title || text.slice(0, 15) || (attachment ? (attachment.name ? attachment.name.replace(/\.[^.]+$/, '') : '圖片筆記') : '附件筆記'),
    content,
  };
}

module.exports = {
  getUserNotes, isValidCategoryName, isValidTagName, normalizeTags, MAX_TAGS, matchKnownCategory, acceptCategoryReview, resolveNoteCategory,
  buildOrganizePrompt, parseJsonObject, appendSourceLinks, organizeTextNote,
};
