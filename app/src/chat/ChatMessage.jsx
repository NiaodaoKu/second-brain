import React, { useState } from 'react';
import { MODE_LABELS, RECURRING_UNSUPPORTED_TEXT, formatTaipeiTime } from './format.js';
import CalendarDraftCard from './CalendarDraftCard.jsx';

const NOTE_TRACE = ['判斷意圖', '整理筆記', '存入大腦'];

function Trace({ steps }) {
  return (
    <details className="trace">
      <summary>處理軌跡 · {steps.length} 步</summary>
      <ol>
        {steps.map((s, i) => <li key={s}><span className="n">{String(i + 1).padStart(2, '0')}</span><span>{s}</span></li>)}
      </ol>
    </details>
  );
}

export default function ChatMessage({ msg, onResend }) {
  const [demoNote, setDemoNote] = useState(false);
  if (msg.role === 'user') {
    const a = msg.attachment;
    return (
      <div className="bubble-user has-attach">
        {a?.kind === 'image' && a.thumb && <img className="bubble-thumb" src={`data:image/jpeg;base64,${a.thumb}`} alt="附加的圖片" />}
        {a && a.kind !== 'image' && <span className="bubble-file">PDF · {a.name}</span>}
        {msg.text && <span>{msg.text}</span>}
      </div>
    );
  }

  const r = msg.result;
  const req = msg.req;

  if (r.kind === 'note_saved') {
    return (
      <div className="bubble-bot">
        <p>已存進大腦。</p>
        <div className="card">
          <div className="card-main">
            <span className="card-title">{r.note?.summary}</span>
            <span className="card-sub">{(r.note?.tags?.length ? r.note.tags : [r.note?.category]).filter(Boolean).map(t => `#${t}`).join(' ')}</span>
          </div>
        </div>
        <Trace steps={NOTE_TRACE} />
      </div>
    );
  }
  if (r.kind === 'reminder_set') {
    return (
      <div className="bubble-bot">
        <p>好，已設定提醒。</p>
        <div className="card">
          <div className="card-main">
            <span className="card-title">{r.reminder?.task}</span>
            <span className="card-sub mono">{formatTaipeiTime(r.reminder?.scheduledAt)}</span>
          </div>
        </div>
      </div>
    );
  }
  if (r.kind === 'reminder_unparsable') {
    return <div className="bubble-bot"><p>我沒抓到提醒的時間，可以再說清楚一點嗎？例如「明天下午三點提醒我交作業」。</p></div>;
  }
  if (r.kind === 'reminder_recurring_unsupported') {
    return <div className="bubble-bot"><p>{RECURRING_UNSUPPORTED_TEXT}</p></div>;
  }
  if (r.kind === 'calendar_draft') {
    return <CalendarDraftCard draft={r.draft} cardId={req?.requestId || String(msg.id)} />;
  }
  if (r.kind === 'calendar_unparsable') {
    return <div className="bubble-bot"><p>我沒抓到行程的日期或時間，可以再說清楚一點嗎？例如「把 11/21 下午兩點的會議加到行事曆」。</p></div>;
  }
  if (r.kind === 'answer') {
    return <div className="bubble-bot"><p className="pre">{r.reply}</p></div>;
  }
  if (r.kind === 'clarify') {
    return (
      <div className="bubble-bot">
        <p>{r.reason === 'classification_failed' ? '剛剛沒判斷出來，你想怎麼處理這句話？' : '我不太確定你想做什麼，你想怎麼處理這句話？'}</p>
        <div className="msg-actions">
          {Object.entries(MODE_LABELS).map(([mode, label]) => (
            <button key={mode} type="button" className="chip" disabled={msg.used} onClick={() => onResend(msg, req.text, mode)}>{label}</button>
          ))}
        </div>
      </div>
    );
  }
  if (r.kind === 'quota_exceeded') {
    return (
      <div className="bubble-bot">
        <p>今天的額度用完了，明天 00:00 重置。</p>
        <div className="msg-actions">
          <button type="button" className="chip" onClick={() => setDemoNote(true)}>升級</button>
        </div>
        {demoNote && <p className="msg-note" role="status">展示用，尚未開放</p>}
      </div>
    );
  }
  if (r.kind === 'auth') {
    return <div className="bubble-bot err"><p role="alert">登入已失效，請到設定登出後重新登入。</p></div>;
  }
  return (
    <div className="bubble-bot err">
      <p role="alert">{r.retryable ? '沒有存成功，內容還在。' : '這則訊息無法送出，請修改內容後再試。'}</p>
      {r.retryable && req.attachment?.stripped && <p className="msg-note">附件已不在，請重新選取後再送出。</p>}
      {r.retryable && !req.attachment?.stripped && (
        <div className="msg-actions">
          <button type="button" className="chip" disabled={msg.used} onClick={() => onResend(msg, req.text, req.mode, true)}>重試</button>
        </div>
      )}
    </div>
  );
}
