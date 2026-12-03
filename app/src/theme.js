// 主題：使用者偏好 'system' | 'dark' | 'light'；預設深色，設定頁可切換
export const THEME_PREFS = ['system', 'dark', 'light'];
const STORAGE_KEY = 'theme-pref';
export const THEME_EVENT = 'theme-pref-change';

export function resolveTheme(pref, systemPrefersLight) {
  if (pref === 'dark' || pref === 'light') return pref;
  return systemPrefersLight ? 'light' : 'dark';
}

export function loadThemePref(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(STORAGE_KEY);
    return THEME_PREFS.includes(value) ? value : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveThemePref(pref, storage = globalThis.localStorage) {
  if (!THEME_PREFS.includes(pref)) throw new Error(`未知的主題設定：${pref}`);
  try { storage?.setItem(STORAGE_KEY, pref); } catch { /* 無法儲存時只影響本次 */ }
  globalThis.dispatchEvent?.(new CustomEvent(THEME_EVENT, { detail: pref }));
}
