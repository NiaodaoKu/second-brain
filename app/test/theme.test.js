// 骨架自帶的最小測試；完整的 P1-A3 由 Codex 補上
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveTheme, loadThemePref, saveThemePref } from '../src/theme.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
};

test('跟隨系統時依系統決定', () => {
  assert.equal(resolveTheme('system', true), 'light');
  assert.equal(resolveTheme('system', false), 'dark');
});

test('手動設定優先於系統', () => {
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('light', false), 'light');
});

test('沒有存過或值無效時預設深色', () => {
  const storage = memoryStorage();
  assert.equal(loadThemePref(storage), 'dark');
  storage.setItem('theme-pref', 'purple');
  assert.equal(loadThemePref(storage), 'dark');
});

test('儲存後讀得回來，未知值會拒絕', () => {
  const storage = memoryStorage();
  saveThemePref('light', storage);
  assert.equal(loadThemePref(storage), 'light');
  assert.throws(() => saveThemePref('purple', storage));
});

test('storage 丟錯時不讓 App 壞掉', () => {
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(loadThemePref(broken), 'dark');
  assert.doesNotThrow(() => saveThemePref('dark', broken));
});
