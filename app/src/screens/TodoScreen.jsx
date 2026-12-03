import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase.js';
import { completeReminder, snoozeReminder } from '../todo/remindersApi.js';
import { enablePush, pushSupport, syncPush } from '../push/pushClient.js';
import { formatReminderTime, groupReminders, reminderState } from '../todo/todoUtils.js';
import CalendarSection from '../calendar/CalendarSection.jsx';
import '../brain/brain.css';
import '../todo/todo.css';

const getToken = () => auth.currentUser.getIdToken();

const STATE_LABEL = { sent: '已提醒', overdue: '已過期' };

function errorText(result) {
  if (result.kind === 'auth') return '登入已失效，請重新登入後再試。';
  if (result.kind === 'not_found') return '找不到這則提醒，可能已被刪除。';
  if (result.retryable) return '網路或伺服器暫時有問題，請稍後重試。';
  return '操作失敗，請重新整理後再試。';
}

function ReminderItem({ reminder, now, busy, error, onComplete, onSnooze }) {
  const state = reminderState(reminder, now);
  return (
    <li className="todo-item">
      <div className="todo-main">
        <span className="todo-content">{reminder.content}</span>
        <span className="todo-meta">
          <span>{formatReminderTime(reminder.scheduled_at, now)}</span>
          {STATE_LABEL[state] && <span className={`todo-badge ${state}`}>{STATE_LABEL[state]}</span>}
        </span>
      </div>
      <div className="todo-actions">
        <button type="button" className="brain-btn primary" disabled={busy} onClick={() => onComplete(reminder.id)}>完成</button>
        <button type="button" className="brain-btn" disabled={busy} onClick={() => onSnooze(reminder.id)}>延後 1 小時</button>
      </div>
      {error && <p className="brain-error" role="alert">{error}</p>}
    </li>
  );
}

function Section({ title, items, busyIds, errors, ...rest }) {
  if (items.length === 0) return null;
  return (
    <section className="todo-section" aria-label={title}>
      <h2 className="todo-heading">{title}</h2>
      <ul className="todo-list">
        {items.map(r => <ReminderItem key={r.id} reminder={r} busy={busyIds.has(r.id)} error={errors[r.id]} {...rest} />)}
      </ul>
    </section>
  );
}

export default function TodoScreen({ user }) {
  const uid = user?.uid;
  const [reminders, setReminders] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [errors, setErrors] = useState({});
  const [pushStatus, setPushStatus] = useState(pushSupport);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState('');

  useEffect(() => {
    if (pushSupport() === 'granted') syncPush({ getToken });
  }, []);

  useEffect(() => {
    if (!uid) return undefined;
    setFailed(false);
    const q = query(collection(db, 'reminders'), where('user_id', '==', uid), limit(100));
    return onSnapshot(
      q,
      snap => setReminders(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setFailed(true),
    );
  }, [uid, attempt]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const alive = useMemo(() => (reminders ? reminders.filter(r => !hiddenIds.has(r.id)) : []), [reminders, hiddenIds]);
  const groups = useMemo(() => groupReminders(alive, now), [alive, now]);

  const setBusy = (id, on) => setBusyIds(prev => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const setError = (id, text) => setErrors(prev => ({ ...prev, [id]: text }));

  async function run(id, action) {
    setBusy(id, true);
    setError(id, '');
    try {
      return await action();
    } catch {
      return { kind: 'error', retryable: true, error: 'network_error' };
    } finally {
      setBusy(id, false);
    }
  }

  async function onComplete(id) {
    setHiddenIds(prev => new Set(prev).add(id));
    const result = await run(id, () => completeReminder({ id, getToken }));
    if (result.kind === 'ok' || result.kind === 'not_found') return;
    setHiddenIds(prev => { const next = new Set(prev); next.delete(id); return next; });
    setError(id, errorText(result));
  }

  async function onSnooze(id) {
    const result = await run(id, () => snoozeReminder({ id, getToken }));
    if (result.kind !== 'ok') setError(id, errorText(result));
  }

  async function onEnablePush() {
    setPushBusy(true);
    setPushError('');
    try {
      const result = await enablePush({ getToken });
      if (result.kind === 'ok') setPushStatus('granted');
      else if (result.kind === 'denied') setPushStatus('denied');
      else setPushError(result.kind === 'auth' ? '登入已失效，請重新登入後再試。' : `開啟通知失敗（${result.error}），請稍後重試。`);
    } catch {
      setPushError('開啟通知失敗（network_error），請稍後重試。');
    } finally {
      setPushBusy(false);
    }
  }

  const header = (
    <>
      <header className="page-head"><span className="eyebrow">TO-DO</span><h1>待辦</h1></header>
      {pushStatus !== 'granted' && (
        <section className="todo-push" aria-label="提醒通知">
          {pushStatus === 'unsupported' && <p>要收到提醒通知，請先把 App 加到主畫面，再從主畫面打開。</p>}
          {pushStatus === 'denied' && <p>通知已關閉，收不到提醒。請到 iPhone「設定 › 通知 › Second Brain」開啟允許通知。</p>}
          {pushStatus === 'default' && <button type="button" className="brain-btn" disabled={pushBusy} onClick={onEnablePush}>{pushBusy ? '開啟中…' : pushError && pushSupport() === 'granted' ? '重試儲存通知' : '開啟通知'}</button>}
          {pushError && <p className="brain-error" role="alert">{pushError}</p>}
        </section>
      )}
      <CalendarSection user={user} />
    </>
  );

  if (failed) {
    return (
      <>
        {header}
        <div className="brain-state" role="alert">
          <p>讀取提醒失敗，請檢查網路後重試。</p>
          <button type="button" className="brain-btn primary" onClick={() => { setReminders(null); setAttempt(a => a + 1); }}>重試</button>
        </div>
      </>
    );
  }

  if (reminders === null) {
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
        <p className="brain-state" role="status">目前沒有提醒，可以在對話說「10 分鐘後提醒我喝水」</p>
      </>
    );
  }

  const shared = { now, busyIds, errors, onComplete, onSnooze };
  return (
    <>
      {header}
      <Section title="今天" items={groups.today} {...shared} />
      <Section title="之後" items={groups.later} {...shared} />
    </>
  );
}
