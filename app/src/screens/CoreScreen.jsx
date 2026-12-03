import React, { useEffect, useRef, useState } from 'react';
import { auth } from '../firebase.js';
import CoreSummary from '../core/CoreSummary.jsx';
import { attachmentPreview, messageForStorage, newRequestId, sendChat } from '../chatApi.js';
import AttachMenu from '../chat/AttachMenu.jsx';
import { prepareAttachment } from '../chat/imageCompress.js';
import ChatMessage from '../chat/ChatMessage.jsx';
import { historyText } from '../chat/format.js';
import { notifyChatAway } from '../chatAwayApi.js';
import UpdateButton from '../update/UpdateButton.jsx';
import '../chat/core-chat.css';

const STATE_LABELS = {
  standby: ['STANDBY', '待命'],
  thinking: ['THINKING', '思考中'],
  syncing: ['SYNCING', '同步大腦'],
  briefing: ['RESPONDING', '回應'],
};

const LOG_PREFIX = 'sb-chat-log:';
// 一段狀態動畫完整播完的時間，與 core3d.js 的 DUR 一致（不直接 import，避免 three.js 進主程式包）
// 同步大腦時間軸（與 core3d.js 一致）：聚合 1 秒，金光掃一次 2 秒；結果晚到時金光會重複掃
const SYNC_GATHER_MS = 1000;
const SYNC_SWEEP_MS = 2000;
function syncRemaining(elapsed) {
  if (elapsed < SYNC_GATHER_MS + SYNC_SWEEP_MS) return SYNC_GATHER_MS + SYNC_SWEEP_MS - elapsed;
  return SYNC_SWEEP_MS - ((elapsed - SYNC_GATHER_MS) % SYNC_SWEEP_MS);
}
const RESPOND_PLAY_MS = 4200;
const SYNCS = new Set(['note_saved']);
const RESPONDS = new Set(['reminder_set', 'answer', 'clarify', 'reminder_unparsable']);
const wait = ms => new Promise(r => setTimeout(r, ms));

// 對話存在這個分頁的 sessionStorage，切到其他頁面再回來不會消失
function loadLog(uid) {
  try { return JSON.parse(sessionStorage.getItem(LOG_PREFIX + uid)) || []; } catch { return []; }
}

export default function CoreScreen({ go, theme, user }) {
  const coreRef = useRef(null);
  const coreApi = useRef(null);
  const runRef = useRef(0);
  const [state, setState] = useState('standby');
  const [messages, setMessages] = useState(() => loadLog(user.uid));
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [attachError, setAttachError] = useState('');
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const listRef = useRef(null);
  const formRef = useRef(null);
  const idRef = useRef(messages.reduce((max, m) => Math.max(max, m.id), 0));
  const nextId = () => ++idRef.current;
  const chatting = messages.length > 0;
  const lastUserIndex = messages.map(m => m.role).lastIndexOf('user');

  useEffect(() => {
    let cancelled = false;
    let core;
    // three.js 很大，延遲載入；沒有 WebGL 時只顯示狀態文字
    import('../core/core3d.js').then(mod => {
      if (cancelled || !mod.webglAvailable()) return;
      mod.setTheme(theme);
      core = mod.mountCore(coreRef.current, { state: 'standby', chainSync: false, onState: key => setState(key) });
      coreApi.current = core;
    }).catch(err => console.error('3D 核心載入失敗：', err));
    return () => { cancelled = true; core?.destroy?.(); coreApi.current = null; };
  }, []);

  const showState = key => {
    if (coreApi.current) coreApi.current.setState(key);
    else setState(key);
  };

  useEffect(() => {
    try { sessionStorage.setItem(LOG_PREFIX + user.uid, JSON.stringify(messages.slice(-50).map(messageForStorage))); } catch {}
  }, [messages]);

  useEffect(() => {
    import('../core/core3d.js').then(mod => mod.setTheme(theme)).catch(() => {});
  }, [theme]);

  useEffect(() => {
    // 對話跟著頁面捲動：有新訊息時捲到最底，讓最新一輪與輸入框在畫面上（核心頁隱藏時不捲）
    const el = listRef.current;
    if (el?.offsetParent) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages, busy]);

  const historyBefore = list => list
    .filter(m => m.role === 'user' || historyText(m.result))
    .map(m => ({ role: m.role, content: m.role === 'user' ? (m.text || '（附件）') : historyText(m.result) }))
    .slice(-6);

  const visibleAgain = () => new Promise(resolve => {
    if (document.visibilityState !== 'hidden') { resolve(); return; }
    const onChange = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', onChange);
      resolve();
    };
    document.addEventListener('visibilitychange', onChange);
  });

  const deliver = async (text, mode, history, fromId, attached, requestId, replaceId) => {
    const run = ++runRef.current;
    setBusy(true);
    let syncStart = null;
    const startSync = () => {
      if (syncStart !== null) return;
      syncStart = Date.now();
      showState('syncing');
    };
    if (attached) startSync();
    else showState('thinking');
    if (fromId) setMessages(list => list.map(m => (m.id === fromId ? { ...m, used: true } : m)));
    let wasHidden = document.visibilityState === 'hidden';
    let lastVisibility = document.visibilityState;
    const onVisibility = () => {
      const visibility = document.visibilityState;
      if (visibility === lastVisibility) return;
      lastVisibility = visibility;
      if (visibility === 'hidden') wasHidden = true;
      void notifyChatAway({ requestId, back: visibility !== 'hidden', getToken: () => auth.currentUser.getIdToken() });
    };
    document.addEventListener('visibilitychange', onVisibility);
    const send = () => sendChat({ text, mode, history, attachment: attached, requestId, onProgress: e => { if (e.action === 'SAVE_NOTE') startSync(); }, getToken: () => auth.currentUser.getIdToken() });
    let result;
    try {
      result = await send();
      if (result.kind === 'error' && result.error === 'network_error' && wasHidden) {
        await visibleAgain();
        result = await send();
      }
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    const show = () => {
      const req = { text, mode, history, attachment: attached, requestId };
      if (replaceId) setMessages(list => list.map(m => (m.id === replaceId ? { id: m.id, role: 'assistant', result, req } : m)));
      else setMessages(list => [...list, { id: nextId(), role: 'assistant', result, req }]);
    };
    // 存筆記：思考中 → 同步大腦（伺服器確認是存筆記就開始播，剩餘時間補滿）播完 → 顯示結果；其他回覆：思考中 → 顯示回覆並播完回應。播完核心才縮小回待命
    setPlaying(true);
    if (SYNCS.has(result.kind)) {
      // 結果一到就先顯示，同步大腦照樣播完（晚到時播完目前這一次金光）才縮回待命
      startSync();
      show();
      setBusy(false);
      await wait(syncRemaining(Date.now() - syncStart));
    } else if (RESPONDS.has(result.kind)) {
      show();
      setBusy(false);
      showState('briefing');
      await wait(RESPOND_PLAY_MS);
    } else {
      show();
      setBusy(false);
    }
    // 回應播放中使用者又送出新訊息時，交給新的那一輪控制核心
    if (run !== runRef.current) return;
    setPlaying(false);
    showState('standby');
  };

  const submit = e => {
    e.preventDefault();
    const text = draft.trim();
    if ((!text && !attachment) || busy || preparing) return;
    const attached = attachment;
    setDraft('');
    setAttachment(null);
    setAttachError('');
    const history = historyBefore(messages);
    const shown = { id: nextId(), role: 'user', text };
    if (attached) shown.attachment = attachmentPreview(attached);
    setMessages(list => [...list, shown]);
    deliver(text, undefined, history, undefined, attached || undefined, newRequestId());
  };

  const pick = async file => {
    setAttachError('');
    setAttachment(null);
    setPreparing(true);
    try {
      setAttachment(await prepareAttachment(file));
    } catch (err) {
      setAttachError(err?.code ? err.message : '這個格式無法讀取');
    } finally {
      setPreparing(false);
    }
  };

  const resend = (msg, text, mode, replace) => {
    if (busy) return;
    const attached = msg.req.attachment?.stripped ? undefined : msg.req.attachment;
    const requestId = msg.req.requestId || newRequestId();
    if (replace) deliver(text, mode, msg.req.history, undefined, attached, requestId, msg.id);
    else deliver(text, mode, msg.req.history, msg.id, attached, requestId);
  };

  const [en, zh] = STATE_LABELS[state] || STATE_LABELS.standby;

  // 打字時先藏導覽列，避免它跟著鍵盤移動（鍵盤收起後的捲動復位在 main.jsx）
  const startTyping = () => {
    document.documentElement.dataset.typing = 'true';
    const vv = window.visualViewport;
    let done = false;
    let timer;
    const scrollToForm = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      vv?.removeEventListener('resize', scrollToForm);
      formRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    };
    vv?.addEventListener('resize', scrollToForm);
    timer = setTimeout(scrollToForm, 600);
  };
  const stopTyping = () => { delete document.documentElement.dataset.typing; };

  return (
    <div className={`core-screen${chatting ? ' has-turns' : ' has-summary'}${busy || playing ? ' busy' : ''}`}>
      <header className="core-head">
        <div className="brand">SECOND BRAIN</div>
        <button type="button" className="avatar-btn" aria-label="設定與帳號" onClick={() => go('settings')}>
          <span className="avatar">B</span>
        </button>
      </header>
      <UpdateButton />
      <section className="core-stage" aria-label="Agent 狀態">
        <div className="core" ref={coreRef}><canvas aria-hidden="true" /></div>
        <div className="core-state">
          <span className="en">{en}</span>
          <span className="zh">{zh}</span>
        </div>
      </section>
      {!chatting && <CoreSummary user={user} />}
      {chatting && (
        <div className="chat-list" ref={listRef} role="log" aria-live="polite" aria-label="對話">
          {messages.map((m, i) => (
            <div key={m.id} className={i < lastUserIndex ? 'turn turn-old' : 'turn'}>
              <ChatMessage msg={m} onResend={resend} />
            </div>
          ))}
          {busy && <p className="sr-only" role="status">{zh}</p>}
        </div>
      )}
      <div className="chat-dock">
      {(preparing || attachment || attachError) && (
        <div className="attach-preview">
          {preparing && <span className="attach-status" role="status">處理圖片中…</span>}
          {!preparing && attachment && (
            <>
              {attachment.kind === 'image'
                ? <img src={`data:image/jpeg;base64,${attachment.thumb}`} alt="已選擇的圖片" />
                : <span className="attach-file">PDF · {attachment.name}</span>}
              <button type="button" className="attach-remove" aria-label="移除附件" onClick={() => setAttachment(null)}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </>
          )}
          {!preparing && attachError && <span className="attach-error" role="alert">{attachError}</span>}
        </div>
      )}
      <form ref={formRef} className={`chat-form${chatting ? ' active' : ''}`} onSubmit={submit}>
        <AttachMenu disabled={busy || preparing} onPick={pick} />
        <label htmlFor="main-ask" className="sr-only">對 Second Brain 說話</label>
        <input
          id="main-ask" type="text" value={draft} maxLength={2000} autoComplete="off"
          onChange={e => setDraft(e.target.value)}
          onFocus={startTyping} onBlur={stopTyping}
        />
        <button type="submit" className="send-btn" aria-label="送出" disabled={busy || preparing || (!draft.trim() && !attachment)}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </form>
      </div>
    </div>
  );
}
