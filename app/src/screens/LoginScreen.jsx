import React, { useEffect, useRef, useState } from 'react';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { GOOGLE_CLIENT_ID, auth } from '../firebase.js';
import { authErrorMessage } from '../authErrors.js';
import '../settings/settings.css';

function loadGis() {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Google 登入元件載入失敗'));
    document.head.appendChild(script);
  });
}

// D4：用 Google Identity Services 取得 ID token，再交給 Firebase signInWithCredential
function GoogleButton({ theme, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    let cancelled = false;
    loadGis().then(() => {
      if (cancelled) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: ({ credential }) => {
          signInWithCredential(auth, GoogleAuthProvider.credential(credential))
            .catch(err => onError(authErrorMessage(err.code)));
        },
      });
      ref.current.replaceChildren();
      window.google.accounts.id.renderButton(ref.current, {
        type: 'standard', width: Math.round(ref.current.getBoundingClientRect().width),
        theme: theme === 'light' ? 'outline' : 'filled_black',
      });
    }).catch(err => onError(err.message));
    return () => { cancelled = true; };
  }, [theme]);
  return (
    <div className="sso-btn google-sso" aria-label="使用 Google 登入">
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
      </svg>
      <div ref={ref} className="gis-slot" />
    </div>
  );
}

export default function LoginScreen({ theme, notice }) {
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState({ text: notice, kind: 'error' });

  useEffect(() => { if (notice) setMessage({ text: notice, kind: 'error' }); }, [notice]);

  const showError = text => setMessage({ text, kind: 'error' });
  return (
    <div className="login">
      <section className="login-hero" aria-label="Second Brain">
        <img src="/icons/icon-192.png" alt="Second Brain App 圖示" width="96" height="96" className="login-logo" />
        <h1>Second Brain</h1>
        <p>登入以同步你的筆記、提醒和行事曆</p>
      </section>

      <form className="login-form" aria-label="登入" onSubmit={event => event.preventDefault()}>
        <div className="field">
          <label htmlFor="login-email">電子郵件</label>
          <input id="login-email" type="email" autoComplete="email" placeholder="you@example.com" />
        </div>
        <div className="field">
          <div className="field-row">
            <label htmlFor="login-pass">密碼</label>
            <button type="button" className="link-btn">忘記密碼？</button>
          </div>
          <div className="pass-box">
            <input id="login-pass" type={showPassword ? 'text' : 'password'}
              autoComplete="current-password" placeholder="至少 8 個字元" />
            <button type="button" className="icon-btn" aria-label={showPassword ? '隱藏密碼' : '顯示密碼'} aria-pressed={showPassword}
              onClick={() => setShowPassword(value => !value)}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="var(--c9)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
          </div>
        </div>
        {message.text && <p className={'login-msg ' + message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
        <button type="submit" className="primary-btn">登入</button>
      </form>

      <div className="divider" aria-hidden="true"><span />或使用其他帳號<span /></div>
      <div className="sso" role="group" aria-label="第三方登入">
        <GoogleButton theme={theme} onError={showError} />
        <button type="button" className="sso-btn" aria-label="使用 Apple 登入">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" /></svg>
        </button>
        <button type="button" className="sso-btn" aria-label="使用 Discord 登入">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="#5865F2"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.1 14.1 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" /></svg>
        </button>
      </div>

      <div className="login-spacer" />
      <p className="login-foot">還沒有帳號？<button type="button" className="link-btn strong">註冊帳號</button></p>
      <p className="login-terms">繼續即表示你同意<a href="#terms">服務條款</a>與<a href="#privacy">隱私權政策</a></p>
    </div>
  );
}
