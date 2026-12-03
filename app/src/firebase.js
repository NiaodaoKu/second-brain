import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { browserLocalPersistence, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';

// Firebase Web 設定是公開值（安全性靠 Firestore 規則與 API 驗證 token），可以放進程式碼
const firebaseConfig = {
  apiKey: 'AIzaSyD4oJcsC2sZSzLqorAmQsA6vju2pje7H8M',
  authDomain: 'burnish-bot.firebaseapp.com',
  projectId: 'burnish-bot',
  appId: '1:621469658877:web:d5281a047e8e8344e01894',
};

// Google Identity Services 用的 OAuth 用戶端（Firebase Google 登入自動建立的 Web client）
export const GOOGLE_CLIENT_ID = '621469658877-henv6f08cnlq0pprdrmuv32idj3u380d.apps.googleusercontent.com';

export const app = initializeApp(firebaseConfig);
// 不載入彈出視窗／跳轉登入的程式（D4）；登入狀態存在 IndexedDB，重開 App 不用重新登入
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
export const db = getFirestore(app);
