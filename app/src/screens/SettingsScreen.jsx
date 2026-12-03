import React, { useEffect, useState } from 'react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase.js';
import { notificationPreferences, heartbeatIsStale } from '../settings/settingsUtils.js';
import { updateNotify, getSettingsInfo } from '../settings/settingsApi.js';
import '../settings/settings.css';
import RubberSegment from '../ui/RubberSegment.jsx';
import SquishSwitch from '../ui/SquishSwitch.jsx';
import { logout } from '../session.js';
import { loadThemePref, saveThemePref } from '../theme.js';
import { enablePush, pushSupport, syncPush } from '../push/pushClient.js';
import { requestCalendar } from '../calendar/calendarApi.js';

const THEME_OPTIONS = [['dark', '深色'], ['light', '淺色'], ['system', '跟隨系統']];

export default function SettingsScreen({ go, user }) {
  const [error, setError] = useState('');
  const [themePref, setThemePref] = useState(loadThemePref);

  const [notify, setNotify] = useState(null);
  const [notifyError, setNotifyError] = useState('');
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [isOwner, setIsOwner] = useState(false);
  const [ownerError, setOwnerError] = useState(false);
  const [heartbeat, setHeartbeat] = useState({ status: 'loading', lastSeen: null });
  const [now, setNow] = useState(Date.now);
  const [pushStatus, setPushStatus] = useState(() => (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true) ? pushSupport() : 'unsupported');
  const [pushSaved, setPushSaved] = useState(false);
  const [pushPending, setPushPending] = useState(false);
  const [pushError, setPushError] = useState('');
  const [calendarConnected, setCalendarConnected] = useState(null);
  const [calendarPending, setCalendarPending] = useState(false);
  const [calendarError, setCalendarError] = useState('');
  const [calendarNotice, setCalendarNotice] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const result = params.get('calendar');
    if (result === 'connected' || result === 'error') {
      setCalendarNotice(result === 'connected' ? 'Google 行事曆已連結。' : '行事曆連結失敗，請重試。');
      history.replaceState(null, '', `${location.pathname}${location.search}#settings`);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setCalendarConnected(null);
    setCalendarError('');
    if (!user) return undefined;
    (async () => {
      try {
        const result = await requestCalendar('status', { getToken: () => user.getIdToken() });
        if (!active) return;
        if (result.kind === 'ok') setCalendarConnected(result.data.connected);
        else setCalendarError(result.kind === 'unconfigured' ? '行事曆功能尚未設定' : '暫時無法讀取行事曆連結狀態。');
      } catch {
        if (active) setCalendarError('暫時無法讀取行事曆連結狀態。');
      }
    })();
    return () => { active = false; };
  }, [user, attempt]);

  async function onCalendarAction() {
    if (calendarPending || calendarConnected === null) return;
    if (calendarConnected && !window.confirm('確定取消連結 Google 行事曆？')) return;
    setCalendarPending(true);
    setCalendarError('');
    try {
      const result = await requestCalendar(calendarConnected ? 'disconnect' : 'start', { getToken: () => user.getIdToken() });
      if (result.kind === 'ok') {
        if (calendarConnected) { setCalendarConnected(false); setCalendarNotice('Google 行事曆已取消連結。'); }
        else location.href = result.data.url;
      } else setCalendarError(result.kind === 'unconfigured' ? '行事曆功能尚未設定' : result.kind === 'auth' ? '登入已失效，請重新登入後再試。' : '行事曆操作失敗，請稍後重試。');
    } catch {
      setCalendarError('行事曆操作失敗，請稍後重試。');
    } finally { setCalendarPending(false); }
  }

  useEffect(() => {
    let active = true;
    setNotify(null);
    setNotifyError('');
    setIsOwner(false);
    setOwnerError(false);
    if (!user?.uid) return undefined;
    async function load() {
      try {
        const snapshot = await getDoc(doc(db, 'users', user.uid));
        if (active) setNotify(notificationPreferences(snapshot.data()?.notify));
      } catch (err) {
        console.error('讀取通知設定失敗:', err);
        if (active) setNotifyError('通知設定讀取失敗，請重試。');
      }
    }
    async function loadOwner() {
      try {
        const result = await getSettingsInfo({ getToken: () => user.getIdToken() });
        if (active) {
          setIsOwner(result.kind === 'ok' && result.data?.isOwner === true);
          setOwnerError(result.kind !== 'ok');
        }
      } catch (err) {
        console.error('讀取服務身分失敗:', err);
        if (active) setOwnerError(true);
      }
    }
    load();
    loadOwner();
    return () => { active = false; };
  }, [user, attempt]);

  useEffect(() => {
    if (pushStatus !== 'granted') return;
    let active = true;
    syncPush({ getToken: () => user.getIdToken() }).then(result => {
      if (active) setPushSaved(result?.kind === 'ok');
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, 'system', 'heartbeat'),
      snapshot => setHeartbeat({ status: 'ready', lastSeen: snapshot.data()?.last_seen }),
      err => { console.error('讀取心跳失敗:', err); setHeartbeat({ status: 'error', lastSeen: null }); });
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => { unsubscribe(); clearInterval(timer); };
  }, []);

  async function toggleNotify(key) {
    if (!notify || pending) return;
    const previous = notify[key];
    setNotify(current => ({ ...current, [key]: !previous }));
    setPending(true);
    setNotifyError('');
    try {
      const result = await updateNotify({ getToken: () => user.getIdToken(), notify: { [key]: !previous } });
      if (result.kind !== 'ok') {
        setNotify(current => ({ ...current, [key]: previous }));
        setNotifyError(result.kind === 'auth' ? '登入已失效，請重新登入後再試。' : '通知設定儲存失敗，請稍後重試。');
      }
    } catch (err) {
      console.error('更新通知設定失敗:', err);
      setNotify(current => ({ ...current, [key]: previous }));
      setNotifyError('通知設定儲存失敗，請稍後重試。');
    } finally {
      setPending(false);
    }
  }

  async function onEnablePush() {
    setPushPending(true);
    setPushError('');
    try {
      const result = await enablePush({ getToken: () => user.getIdToken() });
      if (result.kind === 'ok') { setPushStatus('granted'); setPushSaved(true); }
      else if (result.kind === 'denied') setPushStatus('denied');
      else setPushError(result.kind === 'auth' ? '登入已失效，請重新登入後再試。' : '通知設定失敗，請稍後重試。');
    } catch {
      setPushError('通知設定失敗，請稍後重試。');
    } finally {
      setPushPending(false);
    }
  }

  function chooseTheme(pref) {
    saveThemePref(pref);
    setThemePref(pref);
  }

  async function onLogout() {
    try {
      await logout();
    } catch (err) {
      console.error('登出失敗：', err);
      setError('登出失敗，請稍後再試');
    }
  }

  return (
    <>
      <header className="back-head">
        <button type="button" className="icon-btn" aria-label="返回核心" onClick={() => go('core')}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--c6)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <h1>設定</h1>
      </header>
      <section className="account" aria-label="帳號">
        <span className="account-label">目前登入</span>
        <span className="account-email">{user?.email}</span>
      </section>
      <section className="setting-group" aria-labelledby="appearance-title">
        <h2 id="appearance-title" className="setting-title">外觀</h2>
        <RubberSegment
          items={THEME_OPTIONS.map(([value, label]) => ({ value, label }))}
          value={themePref}
          onChange={chooseTheme}
          size="lg"
          className="settings-theme-segment"
          trackColor="var(--c4)"
          thumbColor="var(--c3)"
          textColor="var(--c6)"
          activeTextColor="var(--c1)"
          aria-label="外觀"
        />
      </section>
      <section className="setting-group" aria-labelledby="notify-title">
        <h2 id="notify-title" className="setting-title">通知</h2>
        {!notify && !notifyError && <p role="status" className="settings-muted">載入中…</p>}
        <div className="settings-row">
          <span>裝置通知</span>
          {(pushStatus === 'default' || pushStatus === 'granted' && !pushSaved) && <button type="button" className="settings-retry" disabled={pushPending} onClick={onEnablePush}>{pushPending ? '開啟中…' : '開啟通知'}</button>}
          {pushStatus === 'granted' && pushSaved && <span className="settings-muted">已開啟</span>}
          {pushStatus === 'denied' && <span className="settings-muted">請到 iPhone 設定 › 通知 › Second Brain 開啟</span>}
          {pushStatus === 'unsupported' && <span className="settings-muted">請把 App 加到主畫面並從主畫面打開</span>}
        </div>
        {pushError && <p role="alert" className="settings-error">{pushError}</p>}
        {notify && [['reminders', '提醒推播'], ['briefing', '每日情報'], ['chat', '對話回覆'], ['solarTerms', '節氣提醒', '節氣當天 08:00 推播節氣名稱']].map(([key, label, hint]) => <div className="settings-row settings-toggle-row" key={key} aria-disabled={pending} onClick={event => { if (!event.target.closest('.squish-switch')) toggleNotify(key); }}>
          <span>{label}{hint && <><br /><small className="settings-muted">{hint}</small></>}</span>
          <SquishSwitch checked={notify[key]} onChange={() => toggleNotify(key)} disabled={pending} ariaLabel={label} width={51} height={31} trackColor="var(--c5)" trackOnColor="var(--c3)" thumbColor="#fff" thumbOnColor="#fff" colorDuration={200} />
        </div>)}
        {notifyError && <p role="alert" className="settings-error">{notifyError}</p>}
        {!notify && notifyError && <button type="button" className="settings-retry" disabled={pending} onClick={() => setAttempt(value => value + 1)}>重試</button>}
      </section>
      <section className="setting-group" aria-labelledby="status-title">
        <h2 id="status-title" className="setting-title">服務狀態</h2>
        <p className="settings-muted" role="status">{heartbeat.status === 'loading' ? '載入中…' : heartbeat.status === 'error' ? '暫時無法讀取服務狀態' : heartbeatIsStale(heartbeat.lastSeen, now) ? '推播服務暫停中，提醒可能延後' : '正常'}</p>
      </section>
      <section className="setting-group" aria-labelledby="services-title">
        <h2 id="services-title" className="setting-title">連結的服務</h2>
        {isOwner && <div className="settings-row"><span>台科大信箱</span><span className="settings-muted">擁有者專用</span></div>}
        {ownerError && <p className="settings-error" role="alert">暫時無法確認連結的服務。<button type="button" className="settings-retry" disabled={pending} onClick={() => setAttempt(value => value + 1)}>重試</button></p>}
        <div className="settings-row"><span>Google 行事曆</span><button type="button" className="settings-retry" disabled={calendarPending || calendarConnected === null || calendarError === '行事曆功能尚未設定'} onClick={onCalendarAction}>{calendarPending ? '處理中…' : calendarConnected ? '取消連結' : '連結'}</button></div>
        {calendarConnected === null && !calendarError && <p className="settings-muted" role="status">讀取行事曆狀態中…</p>}
        {calendarNotice && <p className="settings-muted" role="status">{calendarNotice}</p>}
        {calendarError && <p className="settings-error" role="alert">{calendarError}{calendarError !== '行事曆功能尚未設定' && <button type="button" className="settings-retry" onClick={() => { setCalendarError(''); setAttempt(value => value + 1); }}>重試</button>}</p>}
      </section>
      <nav className="settings-policy" aria-label="使用說明"><a href="#terms">服務條款</a><a href="#privacy">隱私權政策</a></nav>
      {error && <p className="login-msg error" role="alert">{error}</p>}
      <button type="button" className="logout-btn" onClick={onLogout}>登出</button>
    </>
  );
}
