import test from 'node:test';
import assert from 'node:assert/strict';
import { noteKind, noteTags, topTags, filterNotes, sortNotes, stripPreview, splitLinks, formatDate } from '../src/brain/noteUtils.js';

const n = content => ({ content });
const ts = ms => ({ toMillis: () => ms });

test('noteKind: text, link, image, file', () => {
  assert.equal(noteKind(n('蒂卡波湖可以看星空')), 'text');
  assert.equal(noteKind(n('看這個 https://example.com/article')), 'link');
  assert.equal(noteKind(n('![image](https://cdn.example.com/a)')), 'image');
  assert.equal(noteKind(n('圖 https://cdn.example.com/a.JPG?x=1')), 'image');
  assert.equal(noteKind(n('x\n**📎 原始附件：**\nhttps://cdn.example.com/a.pdf')), 'file');
  assert.equal(noteKind({}), 'text');
  assert.equal(noteKind({ content: null }), 'text');
});

test('noteKind precedence: image > file > link > text', () => {
  const att = '**📎 原始附件：**\nhttps://cdn.example.com/a.pdf\nhttps://cdn.example.com/b.png';
  assert.equal(noteKind(n(att)), 'image');
  assert.equal(noteKind(n(`https://example.com/x\n**📎 原始附件：**\nhttps://cdn.example.com/a.pdf`)), 'file');
  assert.equal(noteKind(n('**🔗 參考連結：**\nhttps://example.com/x')), 'link');
});

test('filterNotes: search is case-insensitive over summary/content/category and combines with kind', () => {
  const notes = [
    { summary: 'MESI Cache', content: 'snooping', category: '學習' },
    { summary: '旅遊', content: 'https://example.com', category: 'Travel' },
    { summary: '買菜', content: '牛奶' },
  ];
  assert.equal(filterNotes(notes, { query: 'mesi' }).length, 1);
  assert.equal(filterNotes(notes, { query: 'TRAVEL' }).length, 1);
  assert.equal(filterNotes(notes, { query: '牛奶' }).length, 1);
  assert.equal(filterNotes(notes, { kind: 'link' }).length, 1);
  assert.equal(filterNotes(notes, { kind: 'text' }).length, 2);
  assert.equal(filterNotes(notes, { query: 'mesi', kind: 'link' }).length, 0);
  assert.equal(filterNotes(notes, { query: '  ' }).length, 3);
});

test('sortNotes: newest first, missing dates last, input not mutated', () => {
  const input = [{ id: 'none' }, { id: 'old', created_at: ts(1) }, { id: 'new', created_at: ts(9) }, { id: 'none2', created_at: null }];
  const sorted = sortNotes(input);
  assert.deepEqual(sorted.map(x => x.id), ['new', 'old', 'none', 'none2']);
  assert.equal(input[0].id, 'none');
});

test('stripPreview removes markdown, links and section headings', () => {
  const text = '**重點** 在這裡\n![image](https://a.com/x.png)\n[文章](https://a.com/p) 很好 https://b.com/q\n**🔗 參考連結：**\n- https://c.com';
  assert.equal(stripPreview(text), '重點 在這裡 文章 很好');
  assert.equal(stripPreview('https://a.com'), '');
  assert.equal(stripPreview(null), '');
  assert.equal(stripPreview('a'.repeat(200), 10), `${'a'.repeat(10)}…`);
});

test('splitLinks splits text and URLs, trimming trailing punctuation', () => {
  assert.deepEqual(splitLinks('看 https://a.com/x, 然後 (https://b.com/y). 完'), [
    { type: 'text', value: '看 ' },
    { type: 'link', value: 'https://a.com/x' },
    { type: 'text', value: ', 然後 (' },
    { type: 'link', value: 'https://b.com/y' },
    { type: 'text', value: '). 完' },
  ]);
  assert.deepEqual(splitLinks('純文字'), [{ type: 'text', value: '純文字' }]);
  assert.deepEqual(splitLinks(''), []);
  assert.deepEqual(splitLinks('javascript:alert(1)'), [{ type: 'text', value: 'javascript:alert(1)' }]);
});

test('formatDate uses Asia/Taipei', () => {
  const now = Date.UTC(2026, 10, 6);
  const lateUtc = Date.UTC(2026, 9, 20, 17, 30);
  assert.match(formatDate(ts(lateUtc), { now }), /10\D*21/);
  assert.match(formatDate(ts(lateUtc), { full: true, now }), /01:30/);
  assert.match(formatDate(ts(Date.UTC(2025, 0, 5)), { now }), /2025/);
  assert.equal(formatDate(undefined), '');
});

test('stripBold removes paired markdown bold only', async () => {
  const { stripBold } = await import('../src/brain/noteUtils.js');
  assert.equal(stripBold('**🔗 參考連結：**\nhttps://a.com'), '🔗 參考連結：\nhttps://a.com');
  assert.equal(stripBold('2 * 3 = 6'), '2 * 3 = 6');
  assert.equal(stripBold(null), '');
});

test('noteKind: has_image and attachment_name take priority', () => {
  assert.equal(noteKind({ has_image: true, content: 'plain text' }), 'image');
  assert.equal(noteKind({ has_image: true, attachment_name: 'a.pdf', content: 'x' }), 'image');
  assert.equal(noteKind({ attachment_name: 'a.pdf', content: 'see https://example.com/x' }), 'file');
  assert.equal(noteKind({ has_image: false, content: 'plain' }), 'text');
  assert.equal(noteKind({ attachment_name: '', content: 'plain' }), 'text');
});

test('noteTags falls back to category; topTags ranks by frequency', () => {
  assert.deepEqual(noteTags({ category: '工作' }), ['工作']);
  assert.deepEqual(noteTags({ category: '工作', tags: [] }), ['工作']);
  assert.deepEqual(noteTags({ category: '工作', tags: ['工作', '報告'] }), ['工作', '報告']);
  assert.deepEqual(noteTags({}), []);
  const notes = [{ tags: ['旅行', '日本'] }, { tags: ['日本', '美食'] }, { category: '日本' }, { category: '旅行' }];
  assert.deepEqual(topTags(notes), ['日本', '旅行', '美食']);
  assert.deepEqual(topTags(notes, 1), ['日本']);
});

test('filterNotes: tag filter and search match tags', () => {
  const notes = [
    { id: 'a', summary: 'x', content: '', category: '旅行', tags: ['旅行', '日本'] },
    { id: 'b', summary: 'y', content: '', category: '日本' },
    { id: 'c', summary: 'z', content: '', category: '工作' },
  ];
  assert.deepEqual(filterNotes(notes, { tag: '日本' }).map(n => n.id), ['a', 'b']);
  assert.deepEqual(filterNotes(notes, { tag: '日本', query: 'y' }).map(n => n.id), ['b']);
  assert.deepEqual(filterNotes(notes, { query: '日本' }).map(n => n.id), ['a', 'b']);
  assert.equal(filterNotes(notes, { tag: null }).length, 3);
});
