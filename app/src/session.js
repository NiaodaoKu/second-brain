import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from './firebase.js';

// 登入後向 API 確認 token 與白名單；被拒絕（401/403）才登出，網路或伺服器問題保留登入讓使用者重試
export async function checkWithApi(user, fetchImpl = globalThis.fetch) {
  try {
    const res = await fetchImpl('/api/session', { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
    if (res.ok) return { status: 'signedIn' };
    if (res.status === 403) return { status: 'rejected', notice: '此帳號尚未開放' };
    if (res.status === 401) return { status: 'rejected', notice: '登入已失效，請重新登入' };
    console.error('確認帳號失敗：', res.status);
    return { status: 'error' };
  } catch (err) {
    console.error('確認帳號連線失敗：', err);
    return { status: 'error' };
  }
}

export function useSession(deps = {}) {
  const authImpl = deps.auth ?? auth;
  const onAuthStateChangedImpl = deps.onAuthStateChanged ?? onAuthStateChanged;
  const signOutImpl = deps.signOut ?? signOut;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const [state, setState] = useState({ status: 'loading', user: null, notice: '' });

  const verify = useCallback(async user => {
    setState({ status: 'signedIn', user, notice: '' });
    try {
      const result = await checkWithApi(user, fetchImpl);
      if (result.status === 'rejected') {
        clearChatLogs();
        setState({ status: 'signedOut', user: null, notice: result.notice });
        await signOutImpl(authImpl).catch(err => console.error('登出失敗：', err));
      }
    } catch (err) {
      console.error('確認帳號失敗：', err);
    }
  }, [authImpl, fetchImpl, signOutImpl]);

  useEffect(() => onAuthStateChangedImpl(authImpl, user => {
    if (user) verify(user);
    else { clearChatLogs(); setState(s => ({ status: 'signedOut', user: null, notice: s.status === 'signedOut' ? s.notice : '' })); }
  }), [authImpl, onAuthStateChangedImpl, verify]);

  return {
    ...state,
    retry: () => state.user && verify(state.user),
  };
}

// 對話紀錄存在 sessionStorage（見 CoreScreen），登出時清掉，換帳號登入才不會看到上一位的對話
function clearChatLogs() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    Object.keys(sessionStorage).filter(k => k.startsWith('sb-chat-log')).forEach(k => sessionStorage.removeItem(k));
  } catch (err) {
    console.error(err);
  }
}

export function logout() {
  clearChatLogs();
  return signOut(auth);
}
