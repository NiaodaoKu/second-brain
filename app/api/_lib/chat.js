import intentCore from '../../../core/intent.js';
import notesCore from '../../../core/notes.js';
import brainCore from '../../../core/brain.js';
import remindersCore from '../../../core/reminders.js';
import quotaCore from '../../../core/quota.js';
import { checkSession } from './session.js';
import { addDays, isDate, isDateTime, taipeiIso } from './calendar.js';

const { classifyIntent, isVagueReference } = intentCore;
const { organizeTextNote } = notesCore;
const { queryBrain } = brainCore;
const { createReminder, parseReminderTime } = remindersCore;
const { checkAndConsumeQuota } = quotaCore;

// App 只有一個輸入框：只打名詞或短語（例如「我的部署平台」）通常是在找資料，不是要記下來
const APP_CONTEXT_HINT = '【重要提示】使用者在 App 的單一輸入框對話。如果只輸入名詞、短語或關鍵字，沒有陳述任何新資訊，請判定為 QUERY_BRAIN；明確陳述新的事實、想法，或要求記住時才是 SAVE_NOTE。\n';

const MODEL = 'gemini-3.1-flash-lite';
const RETRY = { retries: 3, delayMs: 2000, timeoutMs: 20000 };
const MODES = ['SAVE_NOTE', 'REMINDER', 'QUERY_BRAIN', 'ADD_CALENDAR'];
const CLARIFY_OPTIONS = ['SAVE_NOTE', 'REMINDER', 'QUERY_BRAIN'];
const MAX_TEXT = 2000;
const MAX_HISTORY = 6;
const MAX_HISTORY_CONTENT = 500;
const MAX_IMAGE_BYTES = 350_000;
const MAX_THUMB_BYTES = 20_000;
const MAX_IMAGE_DIMENSION = 4096;
const MAX_PDF_BYTES = 3_000_000;
const MAX_PDF_NAME = 120;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

function cleanHistory(history) {
  if (history === undefined) return [];
  if (!Array.isArray(history)) return null;
  const items = [];
  for (const item of history.slice(-MAX_HISTORY)) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string') return null;
    items.push({ role: item.role, content: item.content.slice(0, MAX_HISTORY_CONTENT) });
  }
  return items;
}

function decodedBytes(data, maxBytes) {
  if (typeof data !== 'string' || !data || data.length > Math.ceil(maxBytes / 3) * 4 + 4 || !BASE64_PATTERN.test(data)) return null;
  const bytes = Buffer.from(data, 'base64').length;
  return bytes > 0 && bytes <= maxBytes ? bytes : null;
}

const isDimension = n => Number.isInteger(n) && n > 0 && n <= MAX_IMAGE_DIMENSION;

function parseAttachment(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind === 'image') {
    if (raw.mimeType !== 'image/jpeg' || !decodedBytes(raw.data, MAX_IMAGE_BYTES) || !decodedBytes(raw.thumb, MAX_THUMB_BYTES)) return null;
    if (!isDimension(raw.width) || !isDimension(raw.height)) return null;
    return { kind: 'image', mimeType: raw.mimeType, data: raw.data, thumb: raw.thumb, width: raw.width, height: raw.height };
  }
  if (raw.kind === 'pdf') {
    if (raw.mimeType !== 'application/pdf' || !decodedBytes(raw.data, MAX_PDF_BYTES)) return null;
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > MAX_PDF_NAME) return null;
    return { kind: 'pdf', mimeType: raw.mimeType, data: raw.data, name: raw.name };
  }
  return null;
}

function parseRequest(body) {
  if (!body || typeof body !== 'object') return { error: 'invalid_request' };
  const { text, mode } = body;
  const hasAttachment = body.attachment !== undefined && body.attachment !== null;
  if (typeof text !== 'string' || text.length > MAX_TEXT || (!hasAttachment && !text.trim())) return { error: 'invalid_request' };
  if (mode !== undefined && !MODES.includes(mode)) return { error: 'invalid_request' };
  const history = cleanHistory(body.history);
  if (!history) return { error: 'invalid_request' };
  const { requestId } = body;
  if (requestId !== undefined && (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId))) return { error: 'invalid_request' };
  let attachment = null;
  if (hasAttachment) {
    attachment = parseAttachment(body.attachment);
    if (!attachment) return { error: 'invalid_attachment' };
  }
  return { text, mode, history, attachment, requestId };
}

const FIRST_URL = /https:\/\/[^\s]+/;

const CALENDAR_SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, allDay: { type: 'boolean' }, start: { type: 'string' }, end: { type: 'string' } },
  required: ['title', 'allDay', 'start'],
};
const MAX_CALENDAR_TITLE = 200;
const DATETIME_NO_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

function buildCalendarPrompt(text, nowIso) {
  return `你是行事曆助理。現在時間（台北）：${nowIso}。
請把使用者的話解析成一則行事曆事件，嚴格只回傳 JSON（不要 markdown）：
{ "title": 事件標題, "allDay": 是否全天, "start": 開始, "end": 結束 }
規則：
- 時區一律是台北（+08:00）。相對日期（明天、下週三）以現在時間換算；只說月/日時，取最近的未來日期。
- 只有日期、沒有時間：allDay 為 true，start 與 end 都是 YYYY-MM-DD，end 是「不含」的結束日（單日事件的 end 為隔天）。
- 有時間：allDay 為 false，start 與 end 都是 YYYY-MM-DDTHH:mm:00+08:00；沒有說結束時間時，end 為 start 之後 1 小時。
- title 去掉「加到行事曆」之類的指令用語，只留事件本身。
使用者的話：${text}`;
}

function normalizeCalendarDraft(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string') return null;
  const title = raw.title.trim().slice(0, MAX_CALENDAR_TITLE);
  if (!title) return null;
  const clean = value => (typeof value === 'string' ? value.trim() : '');
  const withZone = value => (DATETIME_NO_ZONE.test(value) ? `${value}+08:00` : value);
  const start = clean(raw.start);
  if (isDate(start) || (raw.allDay === true && isDate(start.slice(0, 10)))) {
    const day = start.slice(0, 10);
    const end = clean(raw.end).slice(0, 10);
    return { title, allDay: true, start: day, end: isDate(end) && end > day ? end : addDays(day, 1) };
  }
  const timedStart = withZone(start);
  if (!isDateTime(timedStart)) return null;
  const timedEnd = withZone(clean(raw.end));
  const startMs = Date.parse(timedStart);
  return { title, allDay: false, start: timedStart, end: isDateTime(timedEnd) && Date.parse(timedEnd) > startMs ? timedEnd : taipeiIso(startMs + 3_600_000) };
}

const clarify = (reason, quota) => ({ status: 200, body: { type: 'clarify', reason, options: [...CLARIFY_OPTIONS], quota } });
const failure = (status, error) => ({ status, body: { error, retryable: true } });

export async function handleChat(args, deps) {
  const timing = {};
  const authStart = performance.now();
  const session = await checkSession(args.authHeader, deps);
  timing.auth = elapsedSince(authStart);
  if (session.status !== 200) return Object.defineProperty(session, 'timing', { value: timing });
  let result;
  try {
    result = await runChat(args, deps, timing, args.onProgress || deps.onProgress, session);
  } catch (err) {
    console.error('對話處理失敗：', err);
    if (timing.claimed && deps.releaseChatResult) {
      try { await deps.releaseChatResult(session.body.uid, parseRequest(args.body).requestId); }
      catch (releaseError) { console.error('釋放對話請求失敗：', releaseError); }
    }
    result = { status: 500, body: { error: 'server_error' } };
  }
  if (result.status === 200 && !result.savedDuplicate && deps.saveChatResult) {
    try {
      const request = parseRequest(args.body);
      if (request.requestId) {
        const publicBody = { ...result.body };
        await deps.saveChatResult(session.body.uid, request.requestId, publicBody);
        if (deps.sendChatPush) {
          try { await deps.sendChatPush(session.body.uid, request.requestId, publicBody); }
          catch (err) { console.error('對話完成推播失敗：', err); }
        }
      }
    } catch (err) {
      console.error('儲存對話結果失敗：', err);
      if (deps.releaseChatResult) {
        try { await deps.releaseChatResult(session.body.uid, parseRequest(args.body).requestId); }
        catch (releaseError) { console.error('釋放對話請求失敗：', releaseError); }
      }
      return Object.defineProperty(failure(503, 'save_failed'), 'timing', { value: timing });
    }
  }
  if (result.status !== 200 && timing.claimed && deps.releaseChatResult) {
    try { await deps.releaseChatResult(session.body.uid, parseRequest(args.body).requestId); }
    catch (err) { console.error('釋放對話請求失敗：', err); }
  }
  delete result.savedDuplicate;
  console.log('[chat timing]', JSON.stringify(timing));
  return Object.defineProperty({ ...result }, 'timing', { value: timing });
}

const elapsedSince = start => Math.round(performance.now() - start);

// 額度用完的人在 60 秒內直接回 429，不再觸發與額度檢查同時進行的意圖判斷（避免一直消耗共用的 Gemini 額度）
const QUOTA_BLOCK_MS = 60_000;
const quotaBlocksByDeps = new WeakMap();
function quotaBlocks(deps) {
  if (!quotaBlocksByDeps.has(deps)) quotaBlocksByDeps.set(deps, new Map());
  return quotaBlocksByDeps.get(deps);
}

async function runChat({ body }, deps, timing, onProgress, session) {
  let mark = performance.now();
  const { uid } = session.body;

  const request = parseRequest(body);
  if (request.error) return { status: 400, body: { error: request.error } };
  const { text, mode, history, attachment, requestId } = request;
  if (requestId && deps.getChatResult) {
    try {
      const saved = await deps.getChatResult(uid, requestId);
      if (saved?.body) return { status: 200, body: saved.body, savedDuplicate: true };
      if (saved?.processing) return { status: 409, body: { error: 'request_in_progress', retryable: true } };
    } catch (err) {
      console.error('讀取已完成對話失敗：', err);
      return failure(503, 'read_failed');
    }
  }
  const docId = requestId ? `${uid}_${requestId}` : null;
  timing.gemini = 0;
  const gemini = async (...geminiArgs) => {
    const start = performance.now();
    try {
      return await deps.gemini(...geminiArgs);
    } finally {
      timing.gemini += elapsedSince(start);
    }
  };

  if (requestId && deps.claimChatResult) {
    try {
      const claim = await deps.claimChatResult(uid, requestId);
      if (claim?.body) return { status: 200, body: claim.body, savedDuplicate: true };
      if (!claim?.claimed) return { status: 409, body: { error: 'request_in_progress', retryable: true } };
      Object.defineProperty(timing, 'claimed', { value: true });
    } catch (err) {
      console.error('檢查重複對話失敗：', err);
      return failure(503, 'read_failed');
    }
  }

  if (requestId) {
    mark = performance.now();
    let existing;
    try {
      existing = await deps.findExisting(uid, requestId);
    } catch (err) {
      console.error('檢查重複送出失敗：', err);
      return failure(503, 'read_failed');
    }
    timing.dedupe = elapsedSince(mark);
    if (existing?.kind === 'note') return { status: 200, body: { type: 'note_saved', note: existing.note, duplicate: true } };
    if (existing?.kind === 'reminder') return { status: 200, body: { type: 'reminder_set', reminder: existing.reminder, duplicate: true } };
  }

  const blocked = quotaBlocks(deps).get(uid);
  if (blocked && blocked.until > deps.now().getTime()) {
    return { status: 429, body: { error: 'quota_exceeded', resetAt: blocked.resetAt } };
  }

  mark = performance.now();
  const needsIntent = !attachment && !mode && !isVagueReference(text);
  const intentPromise = needsIntent
    ? (async () => {
      const start = performance.now();
      const historyContext = history.map(h => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content}`).join('\n');
      const intent = await classifyIntent({ gemini, text, historyContext, contextHint: APP_CONTEXT_HINT, retry: RETRY, model: MODEL });
      timing.intent = elapsedSince(start);
      return intent;
    })()
    : null;
  let quotaResult;
  try {
    const limit = await deps.getDailyLimit(uid);
    quotaResult = await checkAndConsumeQuota({ db: deps.db, uid, now: deps.now(), limit });
  } catch (err) {
    console.error('額度檢查失敗：', err);
    return failure(503, 'quota_unavailable');
  }
  timing.quota = elapsedSince(mark);
  if (!quotaResult.allowed) {
    quotaBlocks(deps).set(uid, { until: deps.now().getTime() + QUOTA_BLOCK_MS, resetAt: quotaResult.resetAt });
    return { status: 429, body: { error: 'quota_exceeded', resetAt: quotaResult.resetAt } };
  }
  const quota = { used: quotaResult.used, remaining: quotaResult.remaining };

  try {
    let action = attachment ? 'SAVE_NOTE' : mode;
    if (!action && !needsIntent) return clarify('unknown', quota);
    if (!action) {
      const intent = await intentPromise;
      timing.quotaIntent = elapsedSince(mark);
      if (!intent.ok) return clarify('classification_failed', quota);
      action = intent.action;
    }
    if (!MODES.includes(action)) return clarify('unknown', quota);
    if (typeof onProgress === 'function') {
      try { onProgress({ action }); } catch (err) { console.error('onProgress 失敗：', err); }
    }

    if (action === 'SAVE_NOTE') {
      let organized;
      mark = performance.now();
      try {
        const [categories, tags] = await Promise.all([deps.getUserCategories(uid), deps.getUserTags(uid)]);
        let metadataText = '';
        const firstUrl = attachment ? null : text.match(FIRST_URL)?.[0];
        if (firstUrl) {
          try {
            const meta = await deps.fetchUrlMetadata(firstUrl);
            if (meta && (meta.title || meta.desc)) metadataText = `\n\n網址標題: ${meta.title}\n網址描述: ${meta.desc}`;
          } catch (err) {
            console.error('抓取網頁失敗：', err);
          }
        }
        organized = await organizeTextNote({
          gemini, text, categories, tags, metadataText, retry: RETRY, model: MODEL, reviewCategory: false,
          attachment: attachment ? { mimeType: attachment.mimeType, data: attachment.data, name: attachment.name } : null,
        });
      } catch (err) {
        console.error('整理筆記失敗：', err);
        return failure(502, 'ai_unavailable');
      }
      timing.read = elapsedSince(mark);
      const { content, category, tags, summary } = organized;
      let id;
      mark = performance.now();
      try {
        const toSave = { userId: uid, content, category, tags, summary };
        if (attachment?.kind === 'image') {
          toSave.image = { data: attachment.data, mimeType: attachment.mimeType, thumb: attachment.thumb, width: attachment.width, height: attachment.height };
        } else if (attachment?.kind === 'pdf') {
          toSave.attachmentName = attachment.name;
        }
        if (docId) toSave.id = docId;
        id = await deps.saveNote(toSave);
        timing.save = elapsedSince(mark);
      } catch (err) {
        console.error('儲存筆記失敗：', err);
        return failure(503, 'save_failed');
      }
      const note = { id, summary, category, tags, content };
      if (attachment?.kind === 'image') Object.assign(note, { hasImage: true, thumb: attachment.thumb });
      return { status: 200, body: { type: 'note_saved', note, quota } };
    }

    if (action === 'REMINDER') {
      const reminderId = docId || deps.newId();
      const result = await createReminder({
        userId: uid,
        text,
        reminderId,
        parseReminderTime: t => parseReminderTime({ gemini, text: t, nowIso: deps.nowTaipeiIso(), retry: RETRY, model: MODEL }),
        saveReminder: deps.saveReminder,
      });
      if (!result.ok) {
        if (result.error === 'unparsable_time') return { status: 200, body: { type: 'reminder_unparsable', quota } };
        if (result.error === 'recurring_unsupported') return { status: 200, body: { type: 'reminder_recurring_unsupported', quota } };
        return failure(503, 'save_failed');
      }
      return { status: 200, body: { type: 'reminder_set', reminder: { id: reminderId, task: result.task, scheduledAt: result.scheduledAt }, quota } };
    }

    if (action === 'ADD_CALENDAR') {
      let draft = null;
      try {
        const response = await gemini({
          model: MODEL,
          contents: buildCalendarPrompt(text, deps.nowTaipeiIso()),
          config: { responseMimeType: 'application/json', responseSchema: CALENDAR_SCHEMA, temperature: 0.1 },
        }, RETRY.retries, RETRY.delayMs, RETRY.timeoutMs);
        try {
          draft = normalizeCalendarDraft(JSON.parse(String(response.text).replace(/```json|```/g, '').trim()));
        } catch (err) {
          console.error('解析行事曆草稿失敗：', err);
        }
      } catch (err) {
        console.error('行事曆草稿 AI 呼叫失敗：', err);
        return failure(502, 'ai_unavailable');
      }
      if (!draft) return { status: 200, body: { type: 'calendar_unparsable', quota } };
      return { status: 200, body: { type: 'calendar_draft', draft, quota } };
    }

    let notes;
    mark = performance.now();
    try {
      notes = await deps.getUserNotes(uid);
      timing.read = elapsedSince(mark);
    } catch (err) {
      console.error('讀取筆記失敗：', err);
      return failure(503, 'read_failed');
    }
    const answer = await queryBrain({ gemini, notes, question: text, history, retry: RETRY, model: MODEL });
    if (answer.error) return failure(502, 'ai_unavailable');
    return { status: 200, body: { type: 'answer', found: answer.found, reply: answer.reply, referencedNoteIds: answer.referencedNoteIds, quota } };
  } catch (err) {
    console.error('對話處理失敗：', err);
    return { status: 500, body: { error: 'server_error' } };
  }
}
