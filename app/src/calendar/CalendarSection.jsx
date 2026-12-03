import React, { useEffect, useState } from 'react';
import { requestCalendar } from './calendarApi.js';

const time = value => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const storageKey = uid => `sb-calendar:${uid}`;

let cache = null;
let inflight = null;

function readCache(uid) {
  if (cache?.uid === uid && cache.day === today()) return cache.state;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(uid)));
    if (saved?.day === today() && saved.state?.kind) {
      cache = { uid, day: saved.day, state: saved.state };
      return saved.state;
    }
  } catch {}
  return null;
}

function writeCache(uid, state) {
  cache = { uid, day: today(), state };
  if (state.kind === 'error') return;
  try { localStorage.setItem(storageKey(uid), JSON.stringify({ day: cache.day, state })); } catch {}
}

async function fetchState(user) {
  try {
    const result = await requestCalendar('events', { getToken: () => user.getIdToken() });
    if (result.kind === 'unconfigured') return { kind: 'hidden' };
    if (result.kind !== 'ok') return { kind: 'error' };
    if (result.data.status === 'reconnect') return { kind: 'reconnect' };
    if (result.data.status === 'not_connected') return { kind: 'hidden' };
    return { kind: 'events', events: result.data.events };
  } catch {
    return { kind: 'error' };
  }
}

// 同一使用者同時只打一次 API；登入後就先抓，進到待辦頁時多半已經有結果。
export function loadCalendar(user) {
  if (inflight?.uid === user.uid) return inflight.promise;
  const promise = fetchState(user).then(state => {
    writeCache(user.uid, state);
    return state;
  }).finally(() => { if (inflight?.promise === promise) inflight = null; });
  inflight = { uid: user.uid, promise };
  return promise;
}

export default function CalendarSection({ user }) {
  const [state, setState] = useState(() => readCache(user.uid) || { kind: 'loading' });
  useEffect(() => {
    let active = true;
    const cached = readCache(user.uid);
    if (cached) setState(cached);
    loadCalendar(user).then(next => { if (active) setState(next); });
    return () => { active = false; };
  }, [user]);
  if (state.kind === 'hidden') return null;
  return <section className="todo-section" aria-label="行事曆">
    <h2 className="todo-heading">行事曆</h2>
    {state.kind === 'loading' && <p className="todo-note" role="status">讀取行事曆中…</p>}
    {state.kind === 'reconnect' && <p className="todo-note" role="alert">行事曆授權已失效，請到設定重新連結。</p>}
    {state.kind === 'error' && <p className="todo-note" role="alert">讀取行事曆失敗，請稍後重試。</p>}
    {state.kind === 'events' && (state.events.length ? <ul className="todo-list">{state.events.map(event => <li className="todo-item" key={event.id}><span className="todo-meta">{event.allDay ? '全天' : time(event.start)}</span><span className="todo-content">{event.title}</span></li>)}</ul> : <p className="todo-note">今天沒有行程</p>)}
  </section>;
}
