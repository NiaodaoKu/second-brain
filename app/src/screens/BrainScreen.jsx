import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase.js';
import EmptyBrain from '../brain/EmptyBrain.jsx';
import NoteDetail from '../brain/NoteDetail.jsx';
import { FILTERS, filterNotes, formatDate, noteKind, noteTags, sortNotes, stripPreview, topTags } from '../brain/noteUtils.js';
import '../brain/brain.css';

const KIND_ICON = {
  image: <><rect x="4" y="5" width="16" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M20 16l-5-5-8 8" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  file: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /></>,
  text: <path d="M5 6h14M5 11h14M5 16h9" />,
};

function NoteCard({ note, onOpen }) {
  const preview = stripPreview(note.content);
  const date = formatDate(note.created_at);
  return (
    <button type="button" className="brain-card" onClick={() => onOpen(note.id)}>
      {note.thumb
        ? <img className="brain-card-thumb" src={`data:image/jpeg;base64,${note.thumb}`} alt="" />
        : (
          <span className="brain-card-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{KIND_ICON[noteKind(note)]}</svg>
          </span>
        )}
      <span className="brain-card-main">
        <span className="brain-card-title">{note.summary || '（沒有重點）'}</span>
        {preview && <span className="brain-card-preview">{preview}</span>}
        <span className="brain-card-meta">{[...noteTags(note).map(t => `#${t}`), date].filter(Boolean).join(' · ')}</span>
      </span>
    </button>
  );
}

export default function BrainScreen({ go, user }) {
  const uid = user?.uid;
  const [notes, setNotes] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('all');
  const [tag, setTag] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [deletedIds, setDeletedIds] = useState(() => new Set());

  useEffect(() => {
    if (!uid) return undefined;
    setFailed(false);
    const q = query(collection(db, 'notes'), where('user_id', '==', uid), limit(200));
    return onSnapshot(
      q,
      snap => setNotes(sortNotes(snap.docs.map(d => ({ id: d.id, ...d.data() })))),
      () => setFailed(true),
    );
  }, [uid, attempt]);

  const alive = useMemo(() => (notes ? notes.filter(n => !deletedIds.has(n.id)) : []), [notes, deletedIds]);
  const tags = useMemo(() => {
    const top = topTags(alive);
    return tag && !top.includes(tag) ? [tag, ...top] : top;
  }, [alive, tag]);
  const visible = useMemo(() => filterNotes(alive, { query: search, kind, tag }), [alive, search, kind, tag]);
  const filtered = kind !== 'all' || tag !== null;
  const kindLabel = FILTERS.find(f => f.id === kind)?.label;
  const openNote = openId ? alive.find(n => n.id === openId) : null;

  if (openNote) {
    return (
      <NoteDetail
        key={openNote.id}
        note={openNote}
        onBack={() => setOpenId(null)}
        onDeleted={id => { setDeletedIds(prev => new Set(prev).add(id)); setOpenId(null); }}
      />
    );
  }

  const header = (
    <header className="page-head"><span className="eyebrow">MEMORY</span><h1>大腦</h1></header>
  );

  if (failed) {
    return (
      <>
        {header}
        <div className="brain-state" role="alert">
          <p>讀取筆記失敗，請檢查網路後重試。</p>
          <button type="button" className="brain-btn primary" onClick={() => { setNotes(null); setAttempt(a => a + 1); }}>重試</button>
        </div>
      </>
    );
  }

  if (notes === null) {
    return (
      <>
        {header}
        <p className="brain-state" role="status">載入中…</p>
      </>
    );
  }

  if (alive.length === 0) {
    return (
      <>
        {header}
        <EmptyBrain go={go} />
      </>
    );
  }

  return (
    <>
      {header}
      <div className="brain-search">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--c9)" strokeWidth="1.6" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        <label htmlFor="brain-q" className="brain-sr">搜尋筆記</label>
        <input id="brain-q" type="search" placeholder="搜尋重點、內容、標籤" value={search} onChange={e => setSearch(e.target.value)} />
        <button type="button" className="brain-filter-toggle" aria-label="篩選" aria-expanded={panelOpen} aria-controls="brain-filter-panel" data-active={filtered} onClick={() => setPanelOpen(o => !o)}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
        </button>
      </div>
      {panelOpen && (
        <div id="brain-filter-panel" className="brain-panel">
          <div className="brain-seg" role="radiogroup" aria-label="依類型篩選">
            {FILTERS.map(f => (
              <button key={f.id} type="button" role="radio" aria-checked={kind === f.id} className="brain-seg-item" onClick={() => setKind(f.id)}>{f.label}</button>
            ))}
          </div>
          {tags.length > 0 && (
            <div className="brain-chips" role="group" aria-label="依標籤篩選">
              {tags.map(t => (
                <button key={t} type="button" className="brain-chip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>#{t}</button>
              ))}
            </div>
          )}
          {filtered && <button type="button" className="brain-clear" onClick={() => { setKind('all'); setTag(null); }}>清除篩選</button>}
        </div>
      )}
      {!panelOpen && filtered && (
        <div className="brain-active" aria-label="已套用的篩選">
          {kind !== 'all' && <button type="button" className="brain-chip" aria-pressed="true" aria-label={`移除類型 ${kindLabel}`} onClick={() => setKind('all')}>{kindLabel}<span aria-hidden="true"> ×</span></button>}
          {tag && <button type="button" className="brain-chip" aria-pressed="true" aria-label={`移除標籤 ${tag}`} onClick={() => setTag(null)}>#{tag}<span aria-hidden="true"> ×</span></button>}
        </div>
      )}
      <section className="brain-list" aria-label="筆記">
        {visible.length === 0
          ? <p className="brain-none" role="status">沒有符合的筆記</p>
          : visible.map(note => <NoteCard key={note.id} note={note} onOpen={setOpenId} />)}
      </section>
    </>
  );
}
