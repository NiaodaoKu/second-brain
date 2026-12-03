import React, { useRef, useState } from 'react';
import { auth } from '../firebase.js';
import { newRequestId } from '../chatApi.js';
import { addCalendarEvent } from '../calendar/calendarApi.js';
import { loadCalendar } from '../calendar/CalendarSection.jsx';
import { CALENDAR_ERRORS, FORM_ERRORS, draftToForm, formToEvent, loadCardState, saveCardState } from '../calendar/draftUtils.js';

export default function CalendarDraftCard({ draft, cardId }) {
  const saved = useRef(null);
  if (saved.current === null) {
    saved.current = loadCardState(cardId) || { requestId: newRequestId(), status: 'editing' };
    if (saved.current.status === 'editing') saveCardState(cardId, saved.current);
  }
  const [form, setForm] = useState(() => draftToForm(draft));
  const [status, setStatus] = useState(saved.current.status === 'saving' ? 'editing' : saved.current.status);
  const [htmlLink, setHtmlLink] = useState(saved.current.htmlLink || '');
  const [error, setError] = useState('');
  const saving = status === 'saving';
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const finish = (next, extra = {}) => {
    saved.current = { ...saved.current, status: next, ...extra };
    saveCardState(cardId, saved.current);
    setStatus(next);
  };

  const confirm = async () => {
    if (saving) return;
    const built = formToEvent(form);
    if (built.error) { setError(FORM_ERRORS[built.error]); return; }
    setError('');
    setStatus('saving');
    try {
      const result = await addCalendarEvent({ requestId: saved.current.requestId, event: built.event }, { getToken: () => auth.currentUser.getIdToken() });
      if (result.kind === 'ok' && result.data?.ok) {
        const link = typeof result.data.htmlLink === 'string' ? result.data.htmlLink : '';
        setHtmlLink(link);
        finish('added', { htmlLink: link, title: built.event.title });
        if (auth.currentUser) loadCalendar(auth.currentUser).catch(err => console.error('重新讀取行事曆失敗：', err));
        return;
      }
      if (result.kind === 'ok' && (result.data?.status === 'not_connected' || result.data?.status === 'needs_reconnect')) setError(CALENDAR_ERRORS.reconnect);
      else setError(CALENDAR_ERRORS[result.kind === 'auth' || result.kind === 'invalid' ? result.kind : 'error']);
    } catch (err) {
      console.error('新增行事曆事件失敗：', err);
      setError(CALENDAR_ERRORS.error);
    }
    setStatus('editing');
  };

  if (status === 'cancelled') return <div className="bubble-bot"><p>已取消，沒有加入行事曆。</p></div>;
  if (status === 'added') {
    return (
      <div className="bubble-bot">
        <p>已加入行事曆。</p>
        <div className="card">
          <div className="card-main">
            <span className="card-title">{saved.current.title || form.title}</span>
            {htmlLink && <a className="card-sub cal-link" href={htmlLink} target="_blank" rel="noopener noreferrer">在 Google 行事曆開啟</a>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bubble-bot">
      <p>要把這個行程加入行事曆嗎？可以先修改。</p>
      <div className="cal-draft">
        <label className="cal-field">
          <span>標題</span>
          <input type="text" value={form.title} maxLength={200} disabled={saving} onChange={e => set('title', e.target.value)} />
        </label>
        <label className="cal-switch">
          <input type="checkbox" checked={form.allDay} disabled={saving} onChange={e => set('allDay', e.target.checked)} />
          <span>全天</span>
        </label>
        <div className="cal-row">
          <label className="cal-field">
            <span>開始日期</span>
            <input type="date" value={form.startDate} disabled={saving} onChange={e => set('startDate', e.target.value)} />
          </label>
          {!form.allDay && (
            <label className="cal-field">
              <span>開始時間</span>
              <input type="time" value={form.startTime} disabled={saving} onChange={e => set('startTime', e.target.value)} />
            </label>
          )}
        </div>
        <div className="cal-row">
          <label className="cal-field">
            <span>{form.allDay ? '結束日期（含）' : '結束日期'}</span>
            <input type="date" value={form.endDate} disabled={saving} onChange={e => set('endDate', e.target.value)} />
          </label>
          {!form.allDay && (
            <label className="cal-field">
              <span>結束時間</span>
              <input type="time" value={form.endTime} disabled={saving} onChange={e => set('endTime', e.target.value)} />
            </label>
          )}
        </div>
        {error && <p className="cal-error" role="alert">{error}</p>}
        <div className="msg-actions">
          <button type="button" className="chip" disabled={saving} onClick={confirm}>{saving ? '加入中…' : '加入行事曆'}</button>
          <button type="button" className="chip" disabled={saving} onClick={() => finish('cancelled')}>取消</button>
        </div>
      </div>
    </div>
  );
}
