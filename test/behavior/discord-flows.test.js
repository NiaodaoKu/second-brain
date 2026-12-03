const assert = require('node:assert/strict');
const Module = require('node:module');

function harness({ push = false } = {}) {
  const calls = { notes: [], reminders: [], deleted: [], claimed: [], released: [], sent: [], pushed: [], ai: [], jobs: [], logins: 0, heartbeats: 0 };
  const responses = [];
  let readNotes = [];
  let saveError = null;
  let reminderError = null;
  let due = [];
  let sendError = null;
  let pushError = null;
  class FakeClient {
    constructor() {
      this.handlers = {};
      this.user = { id: 'bot' };
      this.channels = { fetch: async id => ({ send: async text => { calls.sent.push({ id, text }); if (sendError) throw sendError; } }) };
      calls.client = this;
    }
    on(event, callback) { this.handlers[event] = callback; }
    once(event, callback) { this.handlers[event] = callback; }
    async login() { calls.logins++; throw new Error('unexpected login'); }
  }
  const db = {
    getAllWikiConcepts: async () => [],
    getNoteCategories: async () => [],
    getAllNotes: async () => readNotes,
    getNotesByUser: async () => readNotes,
    saveNote: async data => { calls.notes.push(data); if (saveError) throw saveError; return true; },
    saveReminder: async data => { calls.reminders.push(data); if (reminderError) throw reminderError; },
    getDueReminders: async () => due,
    claimReminder: async id => { calls.claimed.push(id); return true; },
    releaseReminder: async id => { calls.released.push(id); },
    getNotificationPreferences: async () => ({ reminders: true, briefing: true }),
    getPushSubscriptions: async () => [{ endpoint: 'https://fcm.googleapis.com/send/test', keys: { p256dh: 'a', auth: 'b' } }],
    removePushSubscription: async () => {},
    deleteExpiredSentReminders: async () => 0,
    deleteReminder: async id => { calls.deleted.push(id); },
    upsertWikiConcept: async () => {},
    replaceNoteWikiLinks: async () => {},
    markNoteWikiFailed: async () => {},
  };
  const fakeModules = {
    dotenv: { config: () => {} },
    'discord.js': { Client: FakeClient, GatewayIntentBits: {}, Partials: {}, Events: { ClientReady: 'ready', MessageCreate: 'message', InteractionCreate: 'interaction', MessageDelete: 'delete' } },
    '@google/genai': { GoogleGenAI: class { constructor() { this.models = { generateContent: async params => {
      calls.ai.push(params);
      assert.ok(responses.length, 'unexpected Gemini request');
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return { text: JSON.stringify(response) };
    } }; } } },
    './db': db,
    './heartbeat': { startHeartbeat: () => { calls.heartbeats++; } },
    'node-cron': { schedule: (expression, callback, options) => calls.jobs.push({ expression, callback, options }) },
    googleapis: { google: {} },
    './google-auth': {},
    imapflow: {},
    mailparser: {},
    'rss-parser': class {},
    mammoth: {},
    'read-excel-file/node': {},
    'web-push': {
      setVapidDetails: () => {},
      sendNotification: async (sub, payload) => { calls.pushed.push({ sub, payload: JSON.parse(payload) }); if (pushError) throw pushError; },
    },
  };
  const originalLoad = Module._load;
  const originalFetch = global.fetch;
  const originalInbox = process.env.INBOX_CHANNEL_ID;
  const originalOwner = process.env.OWNER_UID;
  const originalPublicKey = process.env.VAPID_PUBLIC_KEY;
  const originalPrivateKey = process.env.VAPID_PRIVATE_KEY;
  process.env.OWNER_UID = 'owner-1';
  process.env.INBOX_CHANNEL_ID = 'test-inbox';
  if (push) {
    process.env.VAPID_PUBLIC_KEY = 'test-public';
    process.env.VAPID_PRIVATE_KEY = 'test-private';
  } else {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
  }
  global.fetch = async url => {
    assert.equal(url, 'https://8.8.8.8/photo.png');
    return { headers: { get: () => null }, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer };
  };
  Module._load = function(request, parent, isMain) {
    if (Object.hasOwn(fakeModules, request)) return fakeModules[request];
    return originalLoad.apply(this, arguments);
  };
  const entry = require.resolve('../../index.js');
  delete require.cache[entry];
  let bot;
  try { bot = require(entry); } finally { Module._load = originalLoad; }
  assert.equal(calls.logins, 0);
  assert.equal(calls.jobs.length, 0);
  function message(content, attachments = []) {
    const replies = [];
    return {
      id: 'message-1', url: 'https://discord.example/message-1', content,
      author: { id: 'user-1', bot: false }, channelId: 'test-inbox',
      channel: { isThread: () => false, send: async text => replies.push(text) },
      attachments: new Map(attachments.map((item, i) => [i, item])),
      reactions: { resolve: () => null }, react: async () => {},
      reply: async text => { replies.push(text); }, replies,
    };
  }
  return {
    bot, calls, responses, message,
    setNotes: notes => { readNotes = notes; },
    failSave: error => { saveError = error; },
    failReminder: error => { reminderError = error; },
    setDue: reminders => { due = reminders; },
    failDiscordSend: error => { sendError = error; },
    failPushSend: error => { pushError = error; },
    cleanup: () => {
      global.fetch = originalFetch;
      if (originalInbox === undefined) delete process.env.INBOX_CHANNEL_ID;
      else process.env.INBOX_CHANNEL_ID = originalInbox;
      if (originalOwner === undefined) delete process.env.OWNER_UID;
      else process.env.OWNER_UID = originalOwner;
      if (originalPublicKey === undefined) delete process.env.VAPID_PUBLIC_KEY;
      else process.env.VAPID_PUBLIC_KEY = originalPublicKey;
      if (originalPrivateKey === undefined) delete process.env.VAPID_PRIVATE_KEY;
      else process.env.VAPID_PRIVATE_KEY = originalPrivateKey;
      delete require.cache[entry];
    },
  };
}

const intent = action => ({ action, confidence: 1, needs_expansion: false });
const organized = { category: '統計學', title: '課程筆記', organized_content: '考試範圍是第三到第七章' };
const wiki = { concepts: [{ title: '課程', summary: '考試範圍', body: '考試範圍', aliases: [], backlinks: [] }] };

async function scenario(fn, options) {
  const h = harness(options);
  try { await fn(h); await new Promise(resolve => setImmediate(resolve)); }
  finally { h.cleanup(); }
}

async function run() {
  await scenario(async h => {
    h.responses.push(intent('SAVE_NOTE'), organized, wiki);
    const msg = h.message('課程考試的範圍是第三章到第七章，請幫我把這件事情完整記錄下來。');
    await h.bot.handleMessage(msg);
    assert.equal(h.calls.notes.length, 1);
    assert.equal(h.calls.notes[0].messageId, msg.id);
    assert.equal(h.calls.notes[0].authorId, msg.author.id);
    assert.equal(h.calls.notes[0].content, organized.organized_content);
    assert.match(msg.replies.join('\n'), /收錄/);
  });

  await scenario(async h => {
    h.responses.push(intent('SAVE_NOTE'), organized, wiki);
    const msg = h.message('', [{ name: 'photo.png', url: 'https://8.8.8.8/photo.png', contentType: 'image/png' }]);
    await h.bot.handleMessage(msg);
    assert.ok(h.calls.ai.some(call => Array.isArray(call.contents) && call.contents.some(part => part.inlineData?.mimeType === 'image/png' && part.inlineData.data === 'AQID')));
    assert.equal(h.calls.notes.length, 1);
    assert.match(h.calls.notes[0].content, /考試範圍/);
    assert.match(h.calls.notes[0].content, /photo\.png/);
    assert.match(msg.replies.join('\n'), /收錄/);
  });

  await scenario(async h => {
    h.responses.push(intent('REMINDER'), { task: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00' });
    const msg = h.message('明天早上九點半提醒我喝水');
    await h.bot.handleMessage(msg);
    assert.deepEqual(h.calls.reminders, [{ reminderId: msg.id, authorId: msg.author.id, content: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00', userId: 'owner-1' }]);
    assert.match(msg.replies.join('\n'), /提醒.*喝水/);
  });

  await scenario(async h => {
    h.responses.push(intent('REMINDER'), { task: '喝水', scheduledAt: '2026-11-06T09:30:00+08:00' });
    h.failReminder(new Error('database offline'));
    const msg = h.message('明天早上九點半提醒我喝水');
    await h.bot.handleMessage(msg);
    assert.equal(h.calls.reminders.length, 1);
    assert.deepEqual(msg.replies, ['❌ 提醒儲存失敗，沒有設定成功，請稍後再試。']);
  });

  await scenario(async h => {
    h.setNotes([{ id: 'note-1', category: '統計學', summary: '考試範圍', content: '考第三到第七章' }]);
    h.responses.push(intent('QUERY_BRAIN'), { found: true, reply: '考第三到第七章', referencedNoteIds: ['note-1'] });
    const msg = h.message('考試範圍是哪幾章？');
    await h.bot.handleMessage(msg);
    assert.ok(h.calls.ai.some(call => typeof call.contents === 'string' && call.contents.includes('考第三到第七章')));
    assert.match(msg.replies.join('\n'), /第三到第七章/);
    assert.equal(h.calls.notes.length, 0);
  });

  await scenario(async h => {
    h.responses.push(new Error('classification unavailable'));
    const msg = h.message('記下這段文字');
    await h.bot.handleMessage(msg);
    assert.equal(h.calls.notes.length, 0);
    assert.equal(h.calls.reminders.length, 0);
    assert.equal(h.calls.ai.length, 1);
    assert.match(msg.replies.join('\n'), /意圖解析.*再試/);
  });

  await scenario(async h => {
    h.responses.push(intent('SAVE_NOTE'), organized);
    h.failSave(new Error('database offline'));
    const msg = h.message('課程考試的範圍是第三章到第七章，請幫我把這件事情完整記錄下來。');
    await h.bot.handleMessage(msg);
    assert.equal(h.calls.notes.length, 1);
    assert.match(msg.replies.join('\n'), /失敗.*沒有存入/);
    assert.doesNotMatch(msg.replies.join('\n'), /收錄/);
  });

  await scenario(async h => {
    h.setDue([{ id: 'reminder-1', author_id: 'user-1', content: '喝水' }]);
    h.calls.client.handlers.ready({ user: { tag: 'test-bot' }, guilds: { cache: new Map() } });
    assert.equal(h.calls.heartbeats, 1);
    const job = h.calls.jobs.find(item => item.expression === '* * * * *');
    assert.ok(job, 'missing per-minute reminder schedule');
    await job.callback();
    assert.equal(h.calls.sent.length, 1);
    assert.match(h.calls.sent[0].text, /<@user-1>.*提醒時間到/);
    assert.match(h.calls.sent[0].text, /喝水/);
    assert.deepEqual(h.calls.claimed, ['reminder-1']);
    assert.deepEqual(h.calls.deleted, []);
  });

  await scenario(async h => {
    h.setDue([{ id: 'app-reminder', content: '來自 App' }, { id: 'reminder-2', author_id: 'user-2', content: '吃藥' }]);
    h.calls.client.handlers.ready({ user: { tag: 'test-bot' }, guilds: { cache: new Map() } });
    const job = h.calls.jobs.find(item => item.expression === '* * * * *');
    await job.callback();
    assert.equal(h.calls.sent.length, 1);
    assert.match(h.calls.sent[0].text, /<@user-2>.*提醒時間到/);
    assert.doesNotMatch(h.calls.sent[0].text, /來自 App/);
    assert.deepEqual(h.calls.claimed, ['app-reminder', 'reminder-2']);
    assert.deepEqual(h.calls.deleted, []);
  });

  await scenario(async h => {
    h.setDue([{ id: 'push-reminder', author_id: 'user-1', user_id: 'owner-1', content: '喝水', scheduled_at_ms: Date.now() - 121000 }]);
    h.calls.client.handlers.ready({ user: { tag: 'test-bot' }, guilds: { cache: new Map() } });
    const job = h.calls.jobs.find(item => item.expression === '* * * * *');
    h.failDiscordSend(new Error('Discord offline'));
    await job.callback();
    assert.equal(h.calls.pushed.length, 0);
    assert.deepEqual(h.calls.released, ['push-reminder']);
    h.failDiscordSend(null);
    h.failPushSend(Object.assign(new Error('push offline'), { statusCode: 500 }));
    const originalError = console.error;
    console.error = () => {};
    try { await job.callback(); } finally { console.error = originalError; }
    assert.equal(h.calls.pushed.length, 1);
    assert.match(h.calls.sent.at(-1).text, /^（延遲送達）⏰/);
    assert.equal(h.calls.pushed[0].payload.title, '喝水');
    assert.equal(h.calls.pushed[0].payload.body, '延遲送達');
    assert.deepEqual(h.calls.released, ['push-reminder']);
  }, { push: true });
  console.log('discord behavior tests passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
