import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase.js';
import { deleteNote, updateNote } from './notesApi.js';
import { formatDate, noteTags, splitLinks, stripBold } from './noteUtils.js';

const MAX_TAGS = 3;
const isValidTag = t => /^[\p{L}\p{N} ]{1,16}$/u.test(t);

const getToken = () => auth.currentUser.getIdToken();

function errorText(result) {
  if (result.kind === 'auth') return '登入已失效，請重新登入後再試。';
  if (result.kind === 'not_found') return '找不到這則筆記，可能已被刪除。';
  if (result.retryable) return '網路或伺服器暫時有問題，請稍後重試。';
  return '內容不符合規定，請檢查欄位長度。';
}

function LinkedText({ text }) {
  return splitLinks(stripBold(text)).map((part, i) => (
    part.type === 'link'
      ? <a key={i} href={part.value} target="_blank" rel="noopener noreferrer">{part.value}</a>
      : <React.Fragment key={i}>{part.value}</React.Fragment>
  ));
}

function NoteImage({ id }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    getDoc(doc(db, 'note_images', id)).then(snap => {
      const d = snap.exists() ? snap.data() : null;
      if (cancelled) return;
      if (d?.data) setSrc(`data:${d.mime_type || 'image/jpeg'};base64,${d.data}`);
      else setFailed(true);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [id, attempt]);

  if (failed) {
    return (
      <div className="brain-photo-state" role="alert">
        <span>原圖讀取失敗</span>
        <button type="button" className="brain-btn" onClick={() => setAttempt(a => a + 1)}>重試</button>
      </div>
    );
  }
  if (!src) return <div className="brain-photo-state" role="status">讀取原圖中…</div>;
  return (
    <>
      <button type="button" className="brain-photo" aria-label="放大檢視原圖" onClick={() => setZoom(true)}>
        <img src={src} alt="筆記原圖" />
      </button>
      {zoom && (
        <button type="button" className="brain-viewer" aria-label="關閉大圖" onClick={() => setZoom(false)}>
          <img src={src} alt="筆記原圖（全螢幕）" />
        </button>
      )}
    </>
  );
}

function EditForm({ note, onCancel, onSaved }) {
  const [summary, setSummary] = useState(note.summary || '');
  const [tags, setTags] = useState(() => noteTags(note));
  const [draft, setDraft] = useState('');
  const [content, setContent] = useState(note.content || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = draft.trim();
  const canAdd = pending && isValidTag(pending) && !tags.includes(pending) && tags.length < MAX_TAGS;
  const finalTags = canAdd ? [...tags, pending] : tags;
  const valid = summary.trim() && finalTags.length > 0 && content.trim();

  const addTag = () => {
    if (!canAdd) return;
    setTags(finalTags);
    setDraft('');
  };

  const submit = async event => {
    event.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    const fields = { summary: summary.trim(), tags: finalTags, content: content.trim() };
    const result = await updateNote({ id: note.id, ...fields, getToken });
    setBusy(false);
    if (result.kind === 'ok') onSaved({ ...fields, category: finalTags[0] });
    else setError(errorText(result));
  };

  return (
    <form className="brain-form" onSubmit={submit}>
      <label className="brain-field">
        <span>重點</span>
        <input value={summary} maxLength={100} onChange={e => setSummary(e.target.value)} disabled={busy} />
      </label>
      <div className="brain-field">
        <span id="brain-tags-label">標籤（最多 {MAX_TAGS} 個，第一個為主分類）</span>
        <div className="brain-tag-edit" role="group" aria-labelledby="brain-tags-label">
          {tags.map(t => (
            <span key={t} className="brain-tag">
              #{t}
              <button type="button" aria-label={`移除標籤 ${t}`} onClick={() => setTags(tags.filter(x => x !== t))} disabled={busy}>×</button>
            </span>
          ))}
        </div>
        {tags.length < MAX_TAGS && (
          <div className="brain-tag-add">
            <input
              value={draft}
              maxLength={16}
              placeholder="新增標籤"
              aria-label="新增標籤"
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
              disabled={busy}
            />
            <button type="button" className="brain-btn" onClick={addTag} disabled={busy || !canAdd}>加入</button>
          </div>
        )}
        {pending && !canAdd && <span className="brain-hint">標籤限 16 字內的文字或數字，且不可重複</span>}
      </div>
      <label className="brain-field">
        <span>內容</span>
        <textarea value={content} maxLength={20000} rows={10} onChange={e => setContent(e.target.value)} disabled={busy} />
      </label>
      <p className="brain-error" role="alert" aria-live="polite">{error}</p>
      <div className="brain-actions">
        <button type="submit" className="brain-btn primary" disabled={busy || !valid}>
          {busy ? '儲存中…' : error ? '重試' : '儲存'}
        </button>
        <button type="button" className="brain-btn" onClick={onCancel} disabled={busy}>取消</button>
      </div>
    </form>
  );
}

export default function NoteDetail({ note, onBack, onDeleted }) {
  const [editing, setEditing] = useState(false);
  const [patch, setPatch] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = patch ? { ...note, ...patch } : note;

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await deleteNote({ id: note.id, getToken });
    setBusy(false);
    if (result.kind === 'ok' || result.kind === 'not_found') onDeleted(note.id);
    else setError(errorText(result));
  };

  const date = formatDate(note.created_at, { full: true });

  return (
    <>
      <header className="brain-bar">
        <button type="button" className="brain-icon-btn" aria-label="返回大腦" onClick={onBack}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        {!editing && (
          <div className="brain-bar-actions">
            <button type="button" className="brain-btn" onClick={() => { setEditing(true); setConfirming(false); setError(''); }}>編輯</button>
            <button type="button" className="brain-btn" onClick={() => { setConfirming(true); setError(''); }} disabled={confirming}>刪除</button>
          </div>
        )}
      </header>

      {confirming && !editing && (
        <div className="brain-confirm">
          <span>確定刪除？</span>
          <button type="button" className="brain-btn danger" onClick={remove} disabled={busy}>
            {busy ? '刪除中…' : error ? '重試' : '確定'}
          </button>
          <button type="button" className="brain-btn" onClick={() => { setConfirming(false); setError(''); }} disabled={busy}>取消</button>
        </div>
      )}
      {!editing && <p className="brain-error brain-pad" role="alert" aria-live="polite">{error}</p>}

      <article className="brain-article">
        {editing ? (
          <EditForm
            note={shown}
            onCancel={() => setEditing(false)}
            onSaved={fields => { setPatch(fields); setEditing(false); }}
          />
        ) : (
          <>
            <div className="brain-meta">
              {noteTags(shown).map(t => <span key={t} className="brain-tag">#{t}</span>)}
              {date && <span>{date}</span>}
            </div>
            <h1 className="brain-title">{shown.summary || '（沒有重點）'}</h1>
            {note.has_image === true && <NoteImage id={note.id} />}
            {note.has_image !== true && note.attachment_name && (
              <div className="brain-file-note">
                <span>{note.attachment_name}</span>
                <span>原始 PDF 未保存</span>
              </div>
            )}
            <section aria-label="內容" className="brain-body"><LinkedText text={shown.content || ''} /></section>
            <div className="brain-source">
              <span>原始來源</span>
              {note.message_url
                ? <a href={note.message_url} target="_blank" rel="noopener noreferrer">Discord</a>
                : <span className="brain-source-val">App</span>}
            </div>
          </>
        )}
      </article>
    </>
  );
}
