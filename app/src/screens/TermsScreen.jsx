import React, { useEffect } from 'react';
import '../settings/settings.css';

export default function TermsScreen({ go, user, section = 'terms' }) {
  useEffect(() => {
    if (section === 'privacy') document.getElementById('privacy-policy')?.scrollIntoView();
  }, [section]);
  return <div className="terms-page">
    <header className="back-head"><button type="button" className="icon-btn" aria-label={user ? '返回設定' : '返回登入頁'} onClick={() => go(user ? 'settings' : 'core')}>←</button><h1>使用說明</h1></header>
    <article className="terms-copy">
      <h2>服務條款</h2>
      <p>Second Brain 是課程專題，提供筆記整理、提醒和每日情報，不收取使用費用。服務可能因維護或外部服務狀態暫停，提醒也可能延後。</p>
      <p>AI 整理的內容可能有誤，請自行確認重要資訊。</p>
      <p>連結 Google 行事曆後，App 只讀取今天的行程，不會新增、修改或刪除日曆內容；你可隨時在設定頁取消連結。</p>
      <h2 id="privacy-policy">隱私權政策</h2>
      <p>你提交的筆記、照片、PDF、連結及其內容，會送到 Google Gemini 免費方案處理。免費方案的輸入內容與生成結果可能被 Google 用來改進產品、服務及機器學習技術。</p>
      <p>相關說明可查看 <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Google Gemini API 條款</a>。</p>
      <p>你的資料儲存在 Firebase Firestore，依帳號隔離。在 App 中只有你能查看自己的筆記、照片與提醒，其他一般使用者無法存取；專題維護者與雲端服務供應商仍可能因維運而處理資料。</p>
      <p>開啟推播後，我們會保存裝置的推播訂閱，用於傳送你選擇接收的提醒與每日情報。你可以在設定頁關閉這兩類通知。</p>
      <p>連結行事曆時，Google refresh token 會加密存放在 Firestore，供 App 讀取你今天的行程；取消連結會刪除儲存的 token 並向 Google 申請撤銷。</p>
      <p>若想刪除帳號相關資料，請聯絡專題擁有者提出刪除要求。</p>
    </article>
  </div>;
}
