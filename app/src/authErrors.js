export function authErrorMessage(code) {
  switch (code) {
    case 'auth/network-request-failed': return '網路連線失敗，請檢查連線後再試';
    case 'auth/too-many-requests': return '嘗試次數過多，請稍後再試';
    case 'auth/user-disabled': return '這個帳號已停用，請聯絡管理者';
    default: return 'Google 登入失敗，請稍後再試';
  }
}
