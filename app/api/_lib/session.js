// 驗證 Firebase ID token 並檢查白名單；外部依賴由呼叫端注入，方便測試
export function bearerToken(header) {
  const match = /^Bearer\s+(\S+)$/i.exec(header || '');
  return match ? match[1] : null;
}

export async function checkSession(authHeader, { verifyIdToken, isAllowedEmail }) {
  const token = bearerToken(authHeader);
  if (!token) return { status: 401, body: { error: 'missing_token' } };

  let decoded;
  try {
    decoded = await verifyIdToken(token);
  } catch (err) {
    // auth/* 是 token 本身的問題；其他（例如 Admin 憑證設定錯誤）是伺服器問題，不能讓使用者以為是登入失效
    if (String(err?.code).startsWith('auth/')) return { status: 401, body: { error: 'invalid_token' } };
    console.error('ID token 驗證時發生伺服器錯誤：', err?.code, err?.message);
    return { status: 500, body: { error: 'server_error' } };
  }

  // 目前只開放 Google 登入（帳號的 email 已由 Google 驗證），避免有人先用別人的 email 註冊
  if (decoded.firebase?.sign_in_provider !== 'google.com' || decoded.email_verified !== true) {
    return { status: 403, body: { error: 'not_allowed' } };
  }
  const email = decoded.email?.toLowerCase();
  if (!email) return { status: 403, body: { error: 'not_allowed' } };

  let allowed;
  try {
    allowed = await isAllowedEmail(email);
  } catch (err) {
    console.error('白名單查詢失敗：', err);
    return { status: 503, body: { error: 'allowlist_unavailable' } };
  }
  if (!allowed) return { status: 403, body: { error: 'not_allowed' } };

  return { status: 200, body: { uid: decoded.uid, email } };
}
