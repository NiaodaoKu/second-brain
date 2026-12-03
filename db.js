/**
 * db.js — 資料庫操作模組
 * 使用 Firebase Firestore（Google 免費雲端資料庫）
 * 免費額度：50,000 reads/天，20,000 writes/天，1GB 儲存
 * 完全不需要信用卡，資料永久存在 Google Cloud
 */

const admin = require('firebase-admin');
const { claimReminder: coreClaimReminder } = require('./core/reminders');

let db;
let notesCache = null; // 全域快取，避免每次查詢都去撈 Firestore
const userNotesCache = new Map();

function invalidateNotesCache() {
  notesCache = null;
  userNotesCache.clear();
}
let wikiConceptsCache = null;
let legacyNoteCategories = null;

function tsToIso(value) {
  return value?.toDate?.()?.toISOString?.() ?? null;
}

function normalizeArray(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function mapNoteDoc(doc) {
  const d = doc.data();
  return {
    id:              doc.id,
    content:         d.content,
    category:        d.category,
    summary:         d.summary,
    message_url:     d.message_url,
    author_id:       d.author_id,
    answer:          d.answer || null,
    is_searched:     d.is_searched || false,
    concept_ids:     normalizeArray(d.concept_ids),
    wiki_status:     d.wiki_status || 'pending',
    wiki_compiled_at: tsToIso(d.wiki_compiled_at),
    wiki_error:      d.wiki_error || null,
    created_at:      tsToIso(d.created_at) ?? new Date().toISOString(),
  };
}

function mapWikiConceptDoc(doc) {
  const d = doc.data();
  return {
    id:               doc.id,
    title:            d.title || '',
    aliases:          normalizeArray(d.aliases),
    summary:          d.summary || '',
    body:             d.body || '',
    note_ids:         normalizeArray(d.note_ids),
    backlinks:        normalizeArray(d.backlinks),
    stale:            Boolean(d.stale),
    last_compiled_at: tsToIso(d.last_compiled_at),
    updated_at:       tsToIso(d.updated_at),
  };
}

function mapDailyNewsReportDoc(doc) {
  const d = doc.data();
  return {
    id: doc.id,
    ...d,
    generated_at: tsToIso(d.generated_at),
    updated_at: tsToIso(d.updated_at),
  };
}

/**
 * 初始化 Firebase 連線
 */
async function initDb() {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId:   process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // 環境變數裡的 \n 是字面字元，需要轉成真正的換行
      privateKey:  process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });

  db = admin.firestore();
  console.log('✅ 資料庫初始化完成（Firebase Firestore）');
}

/**
 * 儲存一筆記錄
 * @returns {boolean} 是否成功新增（false 代表 messageId 已存在）
 */
async function saveNote({ messageId, content, category, summary, messageUrl, authorId, userId, answer = null, isSearched = false }) {
  const docRef = db.collection('notes').doc(messageId);

  // 用 messageId 當 document ID，自然去重
  const existing = await docRef.get();
  if (existing.exists) return false;

  await docRef.set({
    content,
    category,
    summary,
    message_url: messageUrl,
    author_id:   authorId,
    ...(userId ? { user_id: userId } : {}),
    answer,
    is_searched: isSearched,
    concept_ids: [],
    wiki_status: 'pending',
    wiki_compiled_at: null,
    wiki_error: null,
    created_at:  admin.firestore.FieldValue.serverTimestamp(),
  });

  invalidateNotesCache(); // 清除快取
  return true;
}

/**
 * 取得所有記錄（供 /recall 查詢用）
 */
async function getAllNotes() {
  // 如果有快取，直接回傳快取結果 (大幅提升查詢速度)
  if (notesCache) {
    return notesCache;
  }

  const snapshot = await db.collection('notes')
    .orderBy('created_at', 'desc')
    .get();

  notesCache = snapshot.docs.map(doc => {
    return mapNoteDoc(doc);
  });
  
  return notesCache;
}

async function getNotesByUser(userId, limit = 500) {
  const key = `${userId}:${limit}`;
  if (userNotesCache.has(key)) return userNotesCache.get(key);
  const snapshot = await db.collection('notes')
    .where('user_id', '==', userId)
    .limit(limit)
    .get();
  const notes = snapshot.docs.map(mapNoteDoc)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  userNotesCache.set(key, notes);
  return notes;
}

async function getNoteCategories() {
  if (!legacyNoteCategories) {
    const notes = await db.collection('notes').select('category').get();
    legacyNoteCategories = [...new Set(notes.docs.map(doc => doc.data().category).filter(Boolean))];
  }
  const categories = await db.collection('note_categories').get();
  return [...new Set([
    ...legacyNoteCategories,
    ...categories.docs.map(doc => doc.data().name).filter(Boolean),
  ])];
}

async function saveBrainReplySources(messageId, noteIds) {
  await db.collection('brain_reply_sources').doc(messageId).set({ note_ids: noteIds });
}

async function getBrainReplySources(messageId) {
  const doc = await db.collection('brain_reply_sources').doc(messageId).get();
  return doc.exists && Array.isArray(doc.data().note_ids) ? doc.data().note_ids : [];
}

async function saveNoteCategory(name) {
  await db.collection('note_categories').doc(name).set({ name });
}

/**
 * 取得單筆記錄
 * @param {string} messageId 
 */
async function getNote(messageId) {
  const doc = await db.collection('notes').doc(messageId).get();
  if (!doc.exists) return null;
  return mapNoteDoc(doc);
}

/**
 * 更新一筆記錄
 * @param {string} messageId 
 * @param {object} updates 
 */
async function updateNote(messageId, updates) {
  try {
    await db.collection('notes').doc(messageId).update(updates);
    invalidateNotesCache(); // 清除快取
    return true;
  } catch (error) {
    console.error('更新筆記失敗:', error);
    return false;
  }
}

/**
 * 刪除一筆記錄
 * @param {string} messageId 
 */
async function deleteNote(messageId) {
  try {
    const docRef = db.collection('notes').doc(messageId);
    const existing = await docRef.get();
    if (!existing.exists) {
      invalidateNotesCache(); // 就算資料庫中沒有這筆，也清除快取，以防快取與資料庫不一致
      return false;
    }

    await docRef.delete();
    invalidateNotesCache(); // 清除快取
    return true;
  } catch (error) {
    console.error('刪除筆記失敗:', error);
    invalidateNotesCache(); // 發生錯誤也清除快取，以策安全
    return false;
  }
}

/**
 * 強制清空筆記快取，以重新向資料庫讀取
 */
function clearNotesCache() {
  invalidateNotesCache();
  console.log('🧹 記憶體快取已清空');
}

// ─── Wiki Concepts ───────────────────────────────────────────

async function getAllWikiConcepts() {
  if (wikiConceptsCache) {
    return wikiConceptsCache;
  }

  const snapshot = await db.collection('wiki_concepts')
    .orderBy('updated_at', 'desc')
    .get();

  wikiConceptsCache = snapshot.docs.map(mapWikiConceptDoc);
  return wikiConceptsCache;
}

async function upsertWikiConcept(conceptId, data, noteId) {
  const now = admin.firestore.FieldValue.serverTimestamp();
  await db.collection('wiki_concepts').doc(conceptId).set({
    title: data.title,
    aliases: normalizeArray(data.aliases),
    summary: data.summary || '',
    body: data.body || '',
    backlinks: normalizeArray(data.backlinks),
    note_ids: admin.firestore.FieldValue.arrayUnion(noteId),
    stale: false,
    last_compiled_at: now,
    updated_at: now,
  }, { merge: true });
  wikiConceptsCache = null;
}

async function markWikiConceptsStale(conceptIds) {
  const ids = [...new Set(normalizeArray(conceptIds))];
  if (ids.length === 0) return;

  const batch = db.batch();
  const now = admin.firestore.FieldValue.serverTimestamp();
  for (const id of ids) {
    batch.set(db.collection('wiki_concepts').doc(id), {
      stale: true,
      updated_at: now,
    }, { merge: true });
  }
  await batch.commit();
  wikiConceptsCache = null;
}

async function removeNoteFromWikiConcepts(noteId, conceptIds) {
  const ids = [...new Set(normalizeArray(conceptIds))];
  if (ids.length === 0) return;

  const now = admin.firestore.FieldValue.serverTimestamp();
  for (const id of ids) {
    const docRef = db.collection('wiki_concepts').doc(id);
    const doc = await docRef.get();
    if (!doc.exists) continue;

    const currentIds = normalizeArray(doc.data().note_ids);
    const remainingIds = currentIds.filter(id => id !== noteId);
    await docRef.update({
      note_ids: admin.firestore.FieldValue.arrayRemove(noteId),
      stale: remainingIds.length === 0 ? true : Boolean(doc.data().stale),
      updated_at: now,
    });
  }
  wikiConceptsCache = null;
}

async function replaceNoteWikiLinks(noteId, oldConceptIds, newConceptIds) {
  const oldIds = [...new Set(normalizeArray(oldConceptIds))];
  const newIds = [...new Set(normalizeArray(newConceptIds))];
  const removeIds = oldIds.filter(id => !newIds.includes(id));

  const updated = await updateNote(noteId, {
    concept_ids: newIds,
    wiki_status: 'compiled',
    wiki_compiled_at: admin.firestore.FieldValue.serverTimestamp(),
    wiki_error: null,
  });
  if (!updated) {
    throw new Error(`更新筆記 Wiki 連結失敗: ${noteId}`);
  }
  await removeNoteFromWikiConcepts(noteId, removeIds);
}

async function markNoteWikiFailed(noteId, error) {
  await updateNote(noteId, {
    wiki_status: 'failed',
    wiki_error: String(error?.message || error || 'unknown error').slice(0, 500),
  });
}

async function resetWikiConcepts() {
  let snapshot = await db.collection('wiki_concepts').limit(400).get();
  while (!snapshot.empty) {
    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    snapshot = await db.collection('wiki_concepts').limit(400).get();
  }
  wikiConceptsCache = null;
}

// ─── Daily email report dedupe ───────────────────────────────

async function getDailyEmailReportStatuses(emailIds) {
  const uniqueIds = [...new Set(normalizeArray(emailIds))];
  const statuses = {};
  for (const emailId of uniqueIds) {
    const doc = await db.collection('daily_email_reports').doc(emailId).get();
    if (!doc.exists) continue;
    const d = doc.data();
    statuses[emailId] = {
      emailId,
      nearDeadlineReminderSent: Boolean(d.near_deadline_reminder_sent),
      reportCount: d.report_count || 0,
      lastReportedAt: tsToIso(d.last_reported_at),
    };
  }
  return statuses;
}

async function markDailyEmailReports(items) {
  const reportItems = Array.isArray(items) ? items.filter(item => item?.emailId) : [];
  if (reportItems.length === 0) return;

  const batch = db.batch();
  const now = admin.firestore.FieldValue.serverTimestamp();
  for (const item of reportItems) {
    const ref = db.collection('daily_email_reports').doc(item.emailId);
    batch.set(ref, {
      email_id: item.emailId,
      source: item.source || '',
      sender: item.sender || '',
      subject: item.subject || '',
      date_hint: item.dateHint || '',
      near_deadline_reminder_sent: Boolean(item.nearDeadlineReminder),
      report_count: admin.firestore.FieldValue.increment(1),
      last_reported_at: now,
      updated_at: now,
    }, { merge: true });
  }
  await batch.commit();
}

// ─── Daily news intelligence ─────────────────────────────────

async function saveDailyNewsReport(report) {
  if (!report?.report_date) throw new Error('每日情報缺少 report_date');
  const now = admin.firestore.FieldValue.serverTimestamp();
  await db.collection('daily_news_reports').doc(report.report_date).set({
    ...report,
    generated_at: now,
    updated_at: now,
  });
}

async function getRecentDailyNewsReports(limit = 14) {
  const snapshot = await db.collection('daily_news_reports')
    .orderBy('generated_at', 'desc')
    .limit(limit)
    .get();
  return snapshot.docs.map(mapDailyNewsReportDoc);
}

async function getLatestDailyNewsReport() {
  const reports = await getRecentDailyNewsReports(1);
  return reports[0] || null;
}

function mergeNewsTrendSignal(existing, reportDate, signal) {
  const seenDates = normalizeArray(existing?.seen_dates);
  const nextSeenDates = seenDates.includes(reportDate)
    ? seenDates
    : [...seenDates, reportDate].sort();
  return {
    topic_id: signal.topic_id,
    title: signal.title || '',
    latest_summary: signal.summary || '',
    latest_relevance: signal.relevance || '',
    latest_level: signal.level || 'test',
    sources: normalizeArray(signal.sources).slice(0, 10),
    first_seen: existing?.first_seen || reportDate,
    last_seen: reportDate,
    seen_dates: nextSeenDates,
    occurrence_count: nextSeenDates.length,
  };
}

async function upsertNewsTrendSignals(reportDate, signals) {
  const validSignals = Array.isArray(signals)
    ? signals.filter(signal => signal?.id && signal?.topic_id)
    : [];

  for (const signal of validSignals) {
    const ref = db.collection('news_trend_signals').doc(signal.id);
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const existing = snapshot.exists ? snapshot.data() : {};
      transaction.set(ref, {
        ...mergeNewsTrendSignal(existing, reportDate, signal),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  }
}

// ─── 提醒功能 ──────────────────────────────────────────────

/**
 * 儲存一筆提醒
 */
async function saveReminder({ reminderId, authorId, userId, content, scheduledAt }) {
  const docRef = db.collection('reminders').doc(reminderId);
  await docRef.set({
    author_id: authorId,
    ...(userId ? { user_id: userId } : {}),
    content,
    scheduled_at: admin.firestore.Timestamp.fromDate(new Date(scheduledAt)),
    status: 'pending',
    created_at: admin.firestore.FieldValue.serverTimestamp(),
  });
  return true;
}

/**
 * 取得時間已到的提醒
 */
async function getDueReminders() {
  const now = admin.firestore.Timestamp.now();
  const snapshot = await db.collection('reminders')
    .where('scheduled_at', '<=', now)
    .orderBy('scheduled_at', 'desc')
    .limit(200)
    .get();

  return snapshot.docs.map(doc => {
    const d = doc.data();
    return {
      id: doc.id,
      status: d.status,
      author_id: d.author_id,
      content: d.content,
      user_id: d.user_id,
      scheduled_at_ms: d.scheduled_at.toMillis(),
    };
  });
}

async function claimReminder(reminderId) {
  const now = new Date();
  return coreClaimReminder({ db, id: reminderId, now, sentAt: admin.firestore.Timestamp.fromDate(now) });
}

async function releaseReminder(reminderId) {
  await db.collection('reminders').doc(reminderId).update({
    status: 'pending',
    sent_at: admin.firestore.FieldValue.delete(),
  });
}

async function getPushUserIds() {
  try {
    const snapshot = await db.collection('users').limit(200).get();
    return snapshot.docs.filter(doc => {
      const subscriptions = doc.data().push_subscriptions;
      return Array.isArray(subscriptions) && subscriptions.length > 0 && doc.data().notify?.briefing !== false;
    }).map(doc => doc.id);
  } catch (error) {
    console.error('讀取推播使用者失敗:', error);
    throw error;
  }
}

async function getSolarTermPushUserIds() {
  try {
    const snapshot = await db.collection('users').limit(200).get();
    return snapshot.docs.filter(doc => {
      const data = doc.data();
      const subscriptions = data.push_subscriptions;
      return Array.isArray(subscriptions) && subscriptions.length > 0 && data.notify?.solarTerms === true;
    }).map(doc => doc.id);
  } catch (error) {
    console.error('讀取節氣推播使用者失敗:', error);
    throw error;
  }
}

async function getNotificationPreferences(userId) {
  try {
    const snap = await db.collection('users').doc(userId).get();
    const notify = snap.exists ? snap.data().notify : null;
    return { reminders: notify?.reminders !== false, briefing: notify?.briefing !== false, chat: notify?.chat !== false, solarTerms: notify?.solarTerms === true };
  } catch (error) {
    console.error('讀取通知設定失敗:', error);
    throw error;
  }
}

async function getPushSubscriptions(userId) {
  const snap = await db.collection('users').doc(userId).get();
  const subscriptions = snap.exists && snap.data().push_subscriptions;
  return Array.isArray(subscriptions) ? subscriptions : [];
}

async function removePushSubscription(userId, endpoint) {
  const ref = db.collection('users').doc(userId);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const subscriptions = snap.data().push_subscriptions;
    if (!Array.isArray(subscriptions)) return;
    tx.update(ref, { push_subscriptions: subscriptions.filter(sub => sub.endpoint !== endpoint) });
  });
}

async function deleteExpiredSentReminders(cutoffDate) {
  const snapshot = await db.collection('reminders')
    .where('sent_at', '<', admin.firestore.Timestamp.fromDate(cutoffDate))
    .limit(200)
    .get();
  if (snapshot.empty) return 0;
  const batch = db.batch();
  snapshot.docs.forEach(doc => batch.delete(doc.ref));
  await batch.commit();
  return snapshot.size;
}

async function deleteExpiredChatRecords(cutoffDate) {
  let deleted = 0;
  for (const collection of ['chat_results', 'chat_away']) {
    const snapshot = await db.collection(collection)
      .where('created_at', '<', admin.firestore.Timestamp.fromDate(cutoffDate))
      .limit(200)
      .get();
    if (snapshot.empty) continue;
    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    deleted += snapshot.size;
  }
  return deleted;
}

/**
 * 取得特定提醒
 */
async function getReminder(reminderId) {
  const doc = await db.collection('reminders').doc(reminderId).get();
  if (!doc.exists) return null;
  const d = doc.data();
  return {
    id: doc.id,
    content: d.content,
    scheduledAt: d.scheduled_at?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
  };
}

/**
 * 取得使用者最新的提醒
 */
async function getLatestReminder(authorId) {
  const snapshot = await db.collection('reminders')
    .where('author_id', '==', authorId)
    .orderBy('created_at', 'desc')
    .limit(1)
    .get();

  if (snapshot.empty) return null;
  const doc = snapshot.docs[0];
  const d = doc.data();
  return {
    id: doc.id,
    content: d.content,
    scheduledAt: d.scheduled_at?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
  };
}

/**
 * 刪除一筆提醒
 */
async function deleteReminder(reminderId) {
  await db.collection('reminders').doc(reminderId).delete();
}

/**
 * 關閉連線（Firebase Admin SDK 本身為長連線，bot 不需要手動關）
 */
async function closeDb() {
  await admin.app().delete();
  console.log('📦 Firebase 連線已關閉');
}

module.exports = { 
  initDb, getDb: () => db, saveNote, getNote, updateNote, getAllNotes, getNotesByUser, deleteNote, closeDb,
  saveBrainReplySources, getBrainReplySources,
  getNoteCategories, saveNoteCategory,
  saveReminder, getDueReminders, claimReminder, releaseReminder, deleteExpiredSentReminders, deleteExpiredChatRecords, getPushUserIds, getSolarTermPushUserIds, getNotificationPreferences, getPushSubscriptions, removePushSubscription, deleteReminder, getReminder, getLatestReminder,
  clearNotesCache, getAllWikiConcepts, upsertWikiConcept, markWikiConceptsStale,
  removeNoteFromWikiConcepts, replaceNoteWikiLinks, markNoteWikiFailed, resetWikiConcepts,
  getDailyEmailReportStatuses, markDailyEmailReports,
  saveDailyNewsReport, getRecentDailyNewsReports, getLatestDailyNewsReport,
  upsertNewsTrendSignals, mergeNewsTrendSignal
};
