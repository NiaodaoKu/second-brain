import React, { Suspense, lazy, useEffect, useLayoutEffect, useState } from 'react';
import { loadThemePref, resolveTheme, THEME_EVENT } from './theme.js';
import NavBar, { TABS } from './NavBar.jsx';
import CoreScreen from './screens/CoreScreen.jsx';
import LoginScreen from './screens/LoginScreen.jsx';
import { useSession } from './session.js';
import { enablePush, pushSupport } from './push/pushClient.js';
import { loadCalendar } from './calendar/CalendarSection.jsx';

const CHUNK_RELOAD_KEY = 'sb-chunk-reload';

export function withChunkReload(load, storage = globalThis.sessionStorage, reload = () => location.reload()) {
  return () => load().then(mod => {
    try { storage?.removeItem(CHUNK_RELOAD_KEY); } catch (err) { console.error(err); }
    return mod;
  }, err => {
    try {
      if (storage && !storage.getItem(CHUNK_RELOAD_KEY)) {
        storage.setItem(CHUNK_RELOAD_KEY, '1');
        reload();
        return new Promise(() => {});
      }
    } catch (storageErr) {
      console.error(storageErr);
    }
    throw err;
  });
}

const BrainScreen = lazy(withChunkReload(() => import('./screens/BrainScreen.jsx')));
const TodoScreen = lazy(withChunkReload(() => import('./screens/TodoScreen.jsx')));
const BriefingScreen = lazy(withChunkReload(() => import('./screens/BriefingScreen.jsx')));
const SettingsScreen = lazy(withChunkReload(() => import('./screens/SettingsScreen.jsx')));
const TermsScreen = lazy(withChunkReload(() => import('./screens/TermsScreen.jsx')));

const SCREENS = { core: CoreScreen, brain: BrainScreen, todo: TodoScreen, briefing: BriefingScreen, settings: SettingsScreen, terms: TermsScreen, privacy: TermsScreen };
const PUSH_ONBOARDING_KEY = 'sb-push-onboarding-seen';
export const SPLASH_MIN_MS = 600;
export const SPLASH_FADE_MS = 200;

export function hideSplash(options = {}) {
  const doc = options.document ?? (typeof document !== 'undefined' ? document : null);
  const splash = options.element ?? doc?.getElementById?.('splash');
  if (!splash || splash.dataset?.hiding === 'true') return;
  if (splash.dataset) splash.dataset.hiding = 'true';
  const now = options.now ?? (() => Date.now());
  const setTimeoutImpl = options.setTimeoutImpl ?? setTimeout;
  const startTime = options.startTime ?? globalThis.__SPLASH_START__ ?? now();
  const elapsed = Math.max(0, now() - startTime);
  const waitMs = Math.max(0, SPLASH_MIN_MS - elapsed);

  const startFade = () => {
    splash.classList?.add?.('splash-out');
    if (splash.style) splash.style.opacity = '0';
    setTimeoutImpl(() => {
      splash.remove?.();
    }, SPLASH_FADE_MS);
  };

  if (waitMs === 0) {
    startFade();
  } else {
    setTimeoutImpl(startFade, waitMs);
  }
}

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}

function screenFromHash() {
  const id = location.hash.replace('#', '').split('?')[0];
  return SCREENS[id] ? id : 'core';
}

function useTheme() {
  const [theme, setTheme] = useState(() => resolveTheme(loadThemePref(), matchMedia('(prefers-color-scheme: light)').matches));
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: light)');
    const update = () => setTheme(resolveTheme(loadThemePref(), mq.matches));
    mq.addEventListener('change', update);
    window.addEventListener(THEME_EVENT, update);
    return () => { mq.removeEventListener('change', update); window.removeEventListener(THEME_EVENT, update); };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => { m.content = theme === 'dark' ? '#0A0C0E' : '#F3F5F8'; });
  }, [theme]);
  return theme;
}

export default function App() {
  const theme = useTheme();
  const session = useSession();
  const [screen, setScreen] = useState(screenFromHash);
  const [pushOnboarding, setPushOnboarding] = useState(false);
  const [pushOnboardingBusy, setPushOnboardingBusy] = useState(false);
  const [pushOnboardingError, setPushOnboardingError] = useState('');

  useEffect(() => {
    if (session.status !== 'signedIn' || !isStandalone() || pushSupport() !== 'default') return;
    try {
      if (localStorage.getItem(`${PUSH_ONBOARDING_KEY}:${session.user.uid}`) !== 'true') setPushOnboarding(true);
    } catch { setPushOnboarding(true); }
  }, [session.status, session.user?.uid]);

  useEffect(() => {
    if (session.status === 'signedIn') loadCalendar(session.user);
  }, [session.status, session.user]);

  async function enableOnboardingPush() {
    setPushOnboardingBusy(true);
    setPushOnboardingError('');
    try { localStorage.setItem(`${PUSH_ONBOARDING_KEY}:${session.user.uid}`, 'true'); } catch {}
    try {
      const result = await enablePush({ getToken: () => session.user.getIdToken() });
      if (result.kind === 'ok') {
        setPushOnboarding(false);
      } else if (result.kind === 'denied') {
        setPushOnboardingError('通知權限已關閉，請到裝置設定中開啟。');
      } else {
        setPushOnboardingError(result.kind === 'auth' ? '登入已失效，請重新登入後再試。' : '通知設定失敗，請稍後重試。');
      }
    } catch {
      setPushOnboardingError('通知設定失敗，請稍後重試。');
    } finally {
      setPushOnboardingBusy(false);
    }
  }

  function dismissPushOnboarding() {
    try { localStorage.setItem(`${PUSH_ONBOARDING_KEY}:${session.user.uid}`, 'true'); } catch {}
    setPushOnboarding(false);
  }

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = id => { location.hash = id; };
  const ready = session.status !== 'loading' || ['terms', 'privacy'].includes(screen);

  useEffect(() => {
    if (ready) hideSplash();
  }, [ready]);

  if (['terms', 'privacy'].includes(screen) && session.status !== 'signedIn') {
    return (
      <div className="app">
        <Suspense fallback={<div className="core-wrap" aria-busy="true" />}>
          <TermsScreen go={go} section={screen} />
        </Suspense>
      </div>
    );
  }

  if (session.status === 'loading') return null;
  if (session.status === 'signedOut') {
    return <div className="app"><LoginScreen theme={theme} notice={session.notice} /></div>;
  }

  const Screen = SCREENS[screen];
  const showNav = TABS.some(t => t.id === screen);

  return (
    <div className="app">
      {pushOnboarding && <section className="push-sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="push-onboarding-title">
        <div className="push-sheet">
          <div className="push-sheet-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
          </div>
          <h2 id="push-onboarding-title">開啟提醒通知</h2>
          <p>提醒到時間、或背景回覆完成時，第二大腦會通知你。之後可在設定頁調整。</p>
          {pushOnboardingError && <p className="push-sheet-error" role="alert">{pushOnboardingError}</p>}
          <button type="button" className="primary-btn" disabled={pushOnboardingBusy} onClick={enableOnboardingPush}>{pushOnboardingBusy ? '設定中…' : '開啟通知'}</button>
          <button type="button" className="push-sheet-later" disabled={pushOnboardingBusy} onClick={dismissPushOnboarding}>稍後再說</button>
        </div>
      </section>}
      {/* 核心頁一直掛著，切到其他頁時只是隱藏，等待中的回覆與對話才不會不見 */}
      <div className="core-wrap" hidden={screen !== 'core'}><CoreScreen go={go} theme={theme} user={session.user} /></div>
      {screen !== 'core' && (
        <Suspense fallback={<div className="core-wrap" aria-busy="true" />}>
          <Screen go={go} theme={theme} user={session.user} section={screen} />
        </Suspense>
      )}
      {showNav && <NavBar current={screen} onSelect={go} />}
    </div>
  );
}
