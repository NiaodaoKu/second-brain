import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';
import geminiCore from '../../../core/gemini.js';

import urlCore from '../../../core/url.js';
import pushCore from '../../../core/push.js';
import webPush from 'web-push';
import { buildChatPayload, shouldSendChatPush } from './chat-away.js';

const { createHedgedGemini } = geminiCore;
const { fetchUrlMetadata } = urlCore;
const { isAllowedPushEndpoint, sendPushToUser } = pushCore;

const CACHE_TTL_MS = 5 * 60 * 1000;

export function createTtlCache(ttlMs = CACHE_TTL_MS, now = Date.now) {
  const entries = new Map();
  return {
    async get(key, load) {
      const hit = entries.get(key);
      if (hit && hit.expiresAt > now()) return hit.value;
      const value = await load();
      entries.set(key, { value, expiresAt: now() + ttlMs });
      return value;
    },
    peek(key) {
      const hit = entries.get(key);
      return hit && hit.expiresAt > now() ? hit.value : undefined;
    },
    set: (key, value) => { entries.set(key, { value, expiresAt: now() + ttlMs }); },
    delete: key => entries.delete(key),
  };
}

function adminApp() {
  if (getApps().length) return getApps()[0];
  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // 從 .env 整段複製到 Vercel 時常連引號一起貼上
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
    }),
  });
}

const firestore = () => getFirestore(adminApp());

const allowlistCache = createTtlCache();
const categoriesCache = createTtlCache();
const dailyLimitCache = createTtlCache();

export const sessionDeps = {
  verifyIdToken: token => getAuth(adminApp()).verifyIdToken(token),
  // 只暫存「不允許」：從白名單移除的人要立刻失效，所以「允許」每次都重新查
  isAllowedEmail: async email => {
    if (allowlistCache.peek(email) === false) return false;
    const allowed = (await firestore().collection('allowed_users').doc(email).get()).exists;
    if (!allowed) allowlistCache.set(email, false);
    return allowed;
  },
};

export const calendarDeps = {
  ...sessionDeps,
  clientId: () => process.env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: () => process.env.GOOGLE_OAUTH_CLIENT_SECRET,
  key: () => process.env.TOKEN_ENCRYPTION_KEY,
  now: () => new Date(),
  fetchImpl: (...args) => fetch(...args),
  saveState: (state, value) => firestore().collection('oauth_states').doc(state).create(value),
  consumeState: state => firestore().runTransaction(async tx => {
    const ref = firestore().collection('oauth_states').doc(state);
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    tx.delete(ref);
    return snap.data();
  }),
  getToken: async uid => (await firestore().collection('google_tokens').doc(uid).get()).data() || null,
  saveToken: (uid, value) => firestore().collection('google_tokens').doc(uid).set(value),
  deleteToken: uid => firestore().collection('google_tokens').doc(uid).delete(),
};

let geminiClient;
let hedgedGemini;
function gemini(...args) {
  if (!hedgedGemini) {
    geminiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    // 3.1 Flash Lite 平常 1 秒內回應；超過 1.2 秒視為卡住，同時改問另一個模型（實測可把最慢壓在 5 秒內）
    hedgedGemini = createHedgedGemini({ generate: p => geminiClient.models.generateContent(p), hedgeAfterMs: 1200 });
  }
  return hedgedGemini(...args);
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

const userTaxonomy = uid => categoriesCache.get(uid, async () => {
  const snap = await firestore().collection('notes').where('user_id', '==', uid).select('category', 'tags').limit(200).get();
  const counts = new Map();
  for (const d of snap.docs) {
    const { category, tags } = d.data();
    for (const tag of Array.isArray(tags) && tags.length ? tags : [category]) {
      if (typeof tag === 'string' && tag) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return {
    categories: [...new Set([...snap.docs.map(d => d.data().category).filter(Boolean), '其他'])],
    tags: [...counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag),
  };
});

const isAlreadyExists = err => err?.code === 6 || err?.code === 'already-exists';

export const chatDeps = {
  ...sessionDeps,
  get db() { return firestore(); },
  gemini,
  getDailyLimit: uid => dailyLimitCache.get(uid, async () => {
    const limit = (await firestore().collection('users').doc(uid).get()).data()?.daily_limit;
    return Number.isInteger(limit) && limit > 0 ? limit : 50;
  }),
  getUserCategories: async uid => (await userTaxonomy(uid)).categories,
  getUserTags: async uid => (await userTaxonomy(uid)).tags,
  getUserNotes: async uid => {
    const snap = await firestore().collection('notes').where('user_id', '==', uid).limit(200).get();
    return snap.docs.map(d => {
      const { category, summary, content, message_url } = d.data();
      return { id: d.id, category, summary, content, message_url };
    });
  },
  fetchUrlMetadata: url => fetchUrlMetadata(url),
  findExisting: async (uid, requestId) => {
    const db = firestore();
    const docId = `${uid}_${requestId}`;
    const noteSnap = await db.collection('notes').doc(docId).get();
    if (noteSnap.exists && noteSnap.data().user_id === uid) {
      const d = noteSnap.data();
      const note = { id: docId, summary: d.summary, category: d.category, tags: d.tags || [d.category], content: d.content };
      if (d.has_image) Object.assign(note, { hasImage: true, thumb: d.thumb });
      return { kind: 'note', note };
    }
    const remSnap = await db.collection('reminders').doc(docId).get();
    if (remSnap.exists && remSnap.data().user_id === uid) {
      const d = remSnap.data();
      return { kind: 'reminder', reminder: { id: docId, task: d.content, scheduledAt: d.scheduled_at.toDate().toISOString() } };
    }
    return null;
  },
  getChatResult: async (uid, requestId) => {
    const snap = await firestore().collection('chat_results').doc(`${uid}_${requestId}`).get();
    if (!snap.exists || snap.data().user_id !== uid) return null;
    const data = snap.data();
    if (data.status === 'complete') return { body: data.body };
    const createdAt = data.created_at?.toDate?.()?.getTime?.() || 0;
    return Date.now() - createdAt > 90_000 ? null : { processing: true };
  },
  claimChatResult: async (uid, requestId) => {
    const ref = firestore().collection('chat_results').doc(`${uid}_${requestId}`);
    return firestore().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const data = snap.data();
        const createdAt = data.created_at?.toDate?.()?.getTime?.() || 0;
        if (!data.body && Date.now() - createdAt > 90_000) {
          tx.update(ref, { created_at: FieldValue.serverTimestamp() });
          return { claimed: true };
        }
        return data.body ? { claimed: false, body: data.body } : { claimed: false };
      }
      tx.create(ref, { user_id: uid, request_id: requestId, status: 'processing', created_at: FieldValue.serverTimestamp() });
      return { claimed: true };
    });
  },
  releaseChatResult: async (uid, requestId) => {
    const ref = firestore().collection('chat_results').doc(`${uid}_${requestId}`);
    await firestore().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists && snap.data().status === 'processing') tx.delete(ref);
    });
  },
  saveChatResult: async (uid, requestId, body) => {
    const db = firestore();
    const ref = db.collection('chat_results').doc(`${uid}_${requestId}`);
    const awayRef = db.collection('chat_away').doc(`${uid}_${requestId}`);
    await db.runTransaction(async tx => {
      const snap = await tx.get(awayRef);
      tx.set(ref, { user_id: uid, request_id: requestId, body, away: snap.exists && snap.data().away === true, status: 'complete', created_at: FieldValue.serverTimestamp() }, { merge: true });
    });
  },
  sendChatPush: async (uid, requestId, body) => {
    if (!process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_PUBLIC_KEY) return;
    const db = firestore();
    const userRef = db.collection('users').doc(uid);
    const resultRef = db.collection('chat_results').doc(`${uid}_${requestId}`);
    const claim = await db.runTransaction(async tx => {
      const [userSnap, resultSnap] = await Promise.all([tx.get(userRef), tx.get(resultRef)]);
      const user = userSnap.data() || {};
      const data = resultSnap.data() || {};
      if (!shouldSendChatPush({ away: data.away, notify: user.notify, privateKey: process.env.VAPID_PRIVATE_KEY, publicKey: process.env.VAPID_PUBLIC_KEY }) || data.push_attempted) return null;
      tx.update(resultRef, { push_attempted: true });
      return Array.isArray(user.push_subscriptions) ? user.push_subscriptions : [];
    });
    if (!claim?.length) return;
    const payload = JSON.stringify(buildChatPayload(body, requestId));
    const sendOne = sub => sendPushToUser({
      userId: uid, payload, getSubscriptions: async () => [sub],
      removeSubscription: async (userId, endpoint) => {
        const ref = userRef;
        await db.runTransaction(async tx => {
          const snap = await tx.get(ref);
          if (snap.exists) tx.update(ref, { push_subscriptions: (snap.data().push_subscriptions || []).filter(sub => sub.endpoint !== endpoint) });
        });
      },
      sendNotification: (sub, payload) => webPush.sendNotification(sub, payload, {
        TTL: 600, timeout: 5000,
        vapidDetails: { subject: 'https://second-brain-tw.vercel.app', publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY },
      }),
    });
    let timeout;
    const completed = await Promise.race([
      Promise.all(claim.map(sendOne)).then(() => true),
      new Promise(resolve => { timeout = setTimeout(() => resolve(false), 4500); }),
    ]);
    clearTimeout(timeout);
    if (!completed) console.error('對話完成推播逾時：', requestId);
  },
  saveNote: async ({ id = null, content, category, tags, summary, userId, image = null, attachmentName = null }) => {
    const db = firestore();
    const ref = id ? db.collection('notes').doc(id) : db.collection('notes').doc();
    const note = {
      content, category, tags, summary, user_id: userId, source: 'app', author_id: null, message_url: null,
      answer: null, is_searched: false, has_image: Boolean(image), created_at: FieldValue.serverTimestamp(),
    };
    if (image) note.thumb = image.thumb;
    if (attachmentName) note.attachment_name = attachmentName;
    const batch = db.batch();
    if (id) batch.create(ref, note); else batch.set(ref, note);
    if (image) {
      const imageRef = db.collection('note_images').doc(ref.id);
      const imageDoc = {
        user_id: userId, data: image.data, mime_type: image.mimeType, width: image.width, height: image.height,
        bytes: Buffer.from(image.data, 'base64').length, created_at: FieldValue.serverTimestamp(),
      };
      if (id) batch.create(imageRef, imageDoc); else batch.set(imageRef, imageDoc);
    }
    try {
      await batch.commit();
    } catch (err) {
      if (id && isAlreadyExists(err) && (await ref.get()).data()?.user_id === userId) {
        categoriesCache.delete(userId);
        return ref.id;
      }
      throw err;
    }
    categoriesCache.delete(userId);
    return ref.id;
  },
  saveReminder: async ({ reminderId, content, scheduledAt, userId }) => {
    const ref = firestore().collection('reminders').doc(reminderId);
    const data = {
      user_id: userId, content, scheduled_at: Timestamp.fromDate(new Date(scheduledAt)),
      status: 'pending', source: 'app', created_at: FieldValue.serverTimestamp(),
    };
    if (!reminderId.startsWith(`${userId}_`)) { await ref.set(data); return; }
    try {
      await ref.create(data);
    } catch (err) {
      if (isAlreadyExists(err) && (await ref.get()).data()?.user_id === userId) return;
      throw err;
    }
  },
  newId: () => firestore().collection('reminders').doc().id,
  now: () => new Date(),
  nowTaipeiIso: () => new Date(Date.now() + TAIPEI_OFFSET_MS).toISOString().replace('Z', '+08:00'),
};

export const chatAwayDeps = {
  ...sessionDeps,
  markChatAway: async (uid, requestId, away) => {
    const db = firestore();
    const awayRef = db.collection('chat_away').doc(`${uid}_${requestId}`);
    const resultRef = db.collection('chat_results').doc(`${uid}_${requestId}`);
    const result = await db.runTransaction(async tx => {
      const snap = await tx.get(resultRef);
      tx.set(awayRef, { user_id: uid, request_id: requestId, away, created_at: FieldValue.serverTimestamp() }, { merge: true });
      if (!snap.exists || snap.data().status !== 'complete') return null;
      tx.update(resultRef, { away });
      return snap.data().body || null;
    });
    if (result && away) {
      try { await chatDeps.sendChatPush(uid, requestId, result); }
      catch (error) { console.error('對話完成推播失敗：', error); }
    }
  },
};

export const notesDeps = {
  ...sessionDeps,
  getNote: async id => {
    const snap = await firestore().collection('notes').doc(id).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },
  updateNote: async (id, fields) => {
    await firestore().collection('notes').doc(id).update({ ...fields, updated_at: FieldValue.serverTimestamp() });
  },
  deleteNoteWithImages: async id => {
    const db = firestore();
    const batch = db.batch();
    batch.delete(db.collection('notes').doc(id));
    batch.delete(db.collection('note_images').doc(id));
    await batch.commit();
  },
};

export const remindersDeps = {
  ...sessionDeps,
  getReminder: async id => {
    const snap = await firestore().collection('reminders').doc(id).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },
  updateReminder: async (id, { scheduledAt }) => {
    await firestore().collection('reminders').doc(id).update({
      scheduled_at: Timestamp.fromDate(scheduledAt), status: 'pending', sent_at: FieldValue.delete(),
    });
  },
  deleteReminder: async id => {
    await firestore().collection('reminders').doc(id).delete();
  },
  now: () => new Date(),
};
export async function savePushSubscription(db, uid, sub, now = () => new Date()) {
  if (!isAllowedPushEndpoint(sub.endpoint)) throw new Error('Invalid push endpoint');
  const ref = db.collection('users').doc(uid);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const stored = snap.data()?.push_subscriptions;
    const current = Array.isArray(stored) ? stored : [];
    const next = current.filter(item => item.endpoint !== sub.endpoint);
    next.push({ ...sub, created_at: now().toISOString() });
    next.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));
    tx.set(ref, { push_subscriptions: next.slice(-10) }, { merge: true });
  });
}

export const pushDeps = {
  ...sessionDeps,
  publicKey: () => process.env.VAPID_PUBLIC_KEY,
  saveSubscription: (uid, sub) => savePushSubscription(firestore(), uid, sub),
};

export function saveNotificationSettings(db, uid, notify) {
  return db.collection('users').doc(uid).set({ notify }, { merge: true });
}

export const settingsDeps = {
  ...sessionDeps,
  saveNotify: (uid, notify) => saveNotificationSettings(firestore(), uid, notify),
  isOwner: email => firestore().collection('allowed_users').doc(email).get()
    .then(snap => snap.exists && snap.data().role === 'owner'),
};
