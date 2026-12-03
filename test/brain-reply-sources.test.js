const assert = require('node:assert/strict');

const dbPath = require.resolve('../db');
const genaiPath = require.resolve('@google/genai');
const discordPath = require.resolve('discord.js');
const realDiscord = require(discordPath);
let notes = [];
let sources = [];
let response = { ids: [], confidence: 0 };
let prompt = '';
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  getAllNotes: async () => notes,
  getNote: async id => notes.find(note => note.id === id) || null,
  getBrainReplySources: async () => sources,
} };
require.cache[genaiPath] = { id: genaiPath, filename: genaiPath, loaded: true, exports: {
  GoogleGenAI: class { constructor() { this.models = { generateContent: async params => {
    prompt = params.contents[0];
    return { text: JSON.stringify(response) };
  } }; } },
} };
require.cache[discordPath].exports = { ...realDiscord, Client: class {
  constructor() { this.user = { id: 'bot' }; }
  on() {}
  once() {}
} };
const { resolveTargetNoteIds, sendLongReply } = require('../index');

async function run() {
  const sent = [];
  await sendLongReply({ channel: { send: async text => ({ id: String(sent.length), text }) } }, 'a'.repeat(2000), async message => sent.push(message));
  assert.deepEqual(sent.map(message => message.text.length), [1900, 100]);

  notes = [
    { id: '1', category: '設備', summary: '電腦', content: '主機板 Z890-PLUS' },
    { id: '2', category: '設備', summary: '周邊', content: '螢幕' },
  ];
  const referenced = { id: 'answer', author: { id: 'bot' }, content: '電腦配置：主機板 Z890-PLUS' };
  const message = { reference: { messageId: 'answer' }, channelId: 'channel', channel: {
    isThread: () => false, messages: { fetch: async () => referenced },
  } };
  sources = ['1'];
  assert.deepEqual((await resolveTargetNoteIds(message, '主機板是 PRO', { userId: 'u' })).ids, ['1']);
  sources = ['1', '2'];
  response = { ids: ['1'], confidence: 0.99 };
  assert.deepEqual((await resolveTargetNoteIds(message, '主機板是 PRO', { userId: 'u' })).ids, ['1']);
  assert.match(prompt, /主機板是 PRO/);
  assert.match(prompt, /電腦配置/);
  response = { ids: ['other'], confidence: 1 };
  const ambiguous = await resolveTargetNoteIds(message, '改這個', { userId: 'u' });
  assert.deepEqual(ambiguous.ids, []);
  assert.equal(ambiguous.candidates.length, 2);
  notes = [notes[0]];
  response = { ids: [], confidence: 0 };
  assert.deepEqual((await resolveTargetNoteIds(message, '改這個', { userId: 'u' })).ids, []);
  sources = [];
  notes = Array.from({ length: 51 }, (_, i) => ({ id: String(i + 10), category: '其他', summary: `筆記 ${i}`, content: '無關' })).concat(notes);
  response = { ids: ['1'], confidence: 0.99 };
  assert.deepEqual((await resolveTargetNoteIds(message, '主機板是 PRO', { userId: 'u' })).ids, ['1']);
  assert.match(prompt, /主機板 Z890-PLUS/);
  console.log('brain reply source tests passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; });

