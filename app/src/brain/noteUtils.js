const URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const TRAILING_PUNCT = /[.,;:!?)\]}、。，；：！？）」』】>]+$/;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif|avif)$/i;
const MD_IMAGE_RE = /!\[[^\]]*\]\(\s*https?:\/\/[^)\s]+\s*\)/;
const ATTACH_MARK = '原始附件';

export const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'link', label: '連結' },
  { id: 'image', label: '圖片' },
  { id: 'text', label: '文字' },
  { id: 'file', label: '檔案' },
];

function cleanUrl(raw) {
  return raw.replace(TRAILING_PUNCT, '');
}

function urlPath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function isImageUrl(url) {
  return IMAGE_EXT.test(urlPath(url));
}

function extractUrls(text) {
  return (text.match(URL_RE) || []).map(cleanUrl).filter(Boolean);
}

function attachmentSection(content) {
  const idx = content.indexOf(ATTACH_MARK);
  if (idx === -1) return '';
  const rest = content.slice(idx);
  const next = rest.indexOf('**🔗', 1);
  return next === -1 ? rest : rest.slice(0, next);
}

// Precedence: image > file > link > text.
export function noteKind(note) {
  if (note?.has_image === true) return 'image';
  if (typeof note?.attachment_name === 'string' && note.attachment_name) return 'file';
  const content = typeof note?.content === 'string' ? note.content : '';
  const urls = extractUrls(content);
  if (MD_IMAGE_RE.test(content) || urls.some(isImageUrl)) return 'image';
  if (extractUrls(attachmentSection(content)).length > 0) return 'file';
  if (urls.length > 0) return 'link';
  return 'text';
}

// 舊筆記（含 Bot 存的）沒有 tags，以 category 當唯一標籤
export function noteTags(note) {
  if (Array.isArray(note?.tags) && note.tags.length) return note.tags.filter(t => typeof t === 'string' && t);
  return typeof note?.category === 'string' && note.category ? [note.category] : [];
}

export function topTags(notes, max = 12) {
  const counts = new Map();
  for (const note of notes) for (const tag of noteTags(note)) counts.set(tag, (counts.get(tag) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, max).map(([tag]) => tag);
}

export function filterNotes(notes, { query = '', kind = 'all', tag = null } = {}) {
  const q = query.trim().toLowerCase();
  return notes.filter(note => {
    if (kind !== 'all' && noteKind(note) !== kind) return false;
    const tags = noteTags(note);
    if (tag && !tags.includes(tag)) return false;
    if (!q) return true;
    return [note.summary, note.content, ...tags]
      .some(v => typeof v === 'string' && v.toLowerCase().includes(q));
  });
}

export function toMillis(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number') return ts;
  return null;
}

export function sortNotes(notes) {
  return notes
    .map(note => ({ note, ms: toMillis(note.created_at) }))
    .sort((a, b) => {
      if (a.ms === null && b.ms === null) return 0;
      if (a.ms === null) return 1;
      if (b.ms === null) return -1;
      return b.ms - a.ms;
    })
    .map(x => x.note);
}

export function stripPreview(content, maxLength = 120) {
  if (typeof content !== 'string') return '';
  const text = content
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*[^*\n]*(?:參考連結|原始附件)[^*\n]*\*\*/g, ' ')
    .replace(URL_RE, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

// Bot 存的內容帶 Markdown 粗體（例如 **🔗 參考連結：**），詳情頁以純文字顯示時拿掉成對的 **
export function stripBold(text) {
  return typeof text === 'string' ? text.replace(/\*\*([^*\n]+)\*\*/g, '$1') : '';
}

export function splitLinks(text) {
  if (typeof text !== 'string' || !text) return [];
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const url = cleanUrl(match[0]);
    if (!url) continue;
    if (match.index > last) parts.push({ type: 'text', value: text.slice(last, match.index) });
    parts.push({ type: 'link', value: url });
    last = match.index + url.length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}

const TZ = 'Asia/Taipei';

export function formatDate(ts, { full = false, now = Date.now() } = {}) {
  const ms = toMillis(ts);
  if (ms === null) return '';
  const parts = (opts, at) => new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, hourCycle: 'h23', ...opts }).format(at);
  const year = date => parts({ year: 'numeric' }, date);
  const sameYear = year(ms) === year(now);
  if (full) {
    return parts({ year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }, ms);
  }
  return sameYear
    ? parts({ month: 'numeric', day: 'numeric' }, ms)
    : parts({ year: 'numeric', month: 'numeric', day: 'numeric' }, ms);
}
