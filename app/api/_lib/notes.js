import { checkSession } from './session.js';
import notesCore from '../../../core/notes.js';

const { isValidTagName, normalizeTags, MAX_TAGS } = notesCore;

const MAX_ID = 200;
const FIELD_LIMITS = { summary: 100, content: 20000, category: 16 };

const failure = (status, error) => ({ status, body: { error, retryable: true } });
const invalid = () => ({ status: 400, body: { error: 'invalid_request' } });

function parseId(body) {
  const { id } = body;
  if (typeof id !== 'string' || !id || id.length > MAX_ID || id.includes('/')) return null;
  return id;
}

function parseFields(body) {
  const fields = {};
  for (const [key, max] of Object.entries(FIELD_LIMITS)) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'string') return null;
    const value = body[key].trim();
    if (!value || value.length > max) return null;
    fields[key] = value;
  }
  if (body.tags !== undefined) {
    const { tags } = body;
    if (!Array.isArray(tags) || tags.length < 1 || tags.length > MAX_TAGS || !tags.every(isValidTagName)) return null;
    fields.tags = normalizeTags(tags);
    fields.category = fields.tags[0];
  }
  return Object.keys(fields).length ? fields : null;
}

export async function handleNotes({ method, authHeader, body }, deps) {
  const session = await checkSession(authHeader, deps);
  if (session.status !== 200) return session;
  const { uid } = session.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const id = parseId(body);
  if (!id) return invalid();
  let fields;
  if (method === 'PATCH') {
    fields = parseFields(body);
    if (!fields) return invalid();
  } else if (method !== 'DELETE') {
    return { status: 405, body: { error: 'method_not_allowed' } };
  }

  let note;
  try {
    note = await deps.getNote(id);
  } catch (err) {
    console.error('讀取筆記失敗：', err);
    return failure(503, 'read_failed');
  }
  if (!note || note.user_id !== uid) return { status: 404, body: { error: 'not_found' } };

  if (fields?.category && !fields.tags && Array.isArray(note.tags) && note.tags.length) {
    fields.tags = normalizeTags(note.tags.slice(1), { first: fields.category });
  }

  try {
    if (method === 'PATCH') {
      await deps.updateNote(id, fields);
      const merged = { ...note, ...fields };
      return { status: 200, body: { note: { id, summary: merged.summary, content: merged.content, category: merged.category, tags: merged.tags || [merged.category] } } };
    }
    await deps.deleteNoteWithImages(id);
    return { status: 200, body: { deleted: id } };
  } catch (err) {
    console.error('寫入筆記失敗：', err);
    return failure(503, 'save_failed');
  }
}
