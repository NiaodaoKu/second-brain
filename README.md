# Burnish — 第二大腦

Burnish 是一套個人「第二大腦」：把筆記、圖片、連結和待辦交給它，它負責分類、記住、提醒，需要時再幫你找回來。

專案由兩個部分組成，共用同一個 Firestore 資料庫與 `core/` 處理邏輯：

- **Discord Bot**：在 Discord 頻道直接丟訊息、圖片或網址，不用記指令。
- **Second Brain App**：PWA，可加到 iPhone 主畫面，用 Google 帳號登入，每位使用者只看得到自己的資料。

> 本倉庫是課程繳交用的程式碼快照。實際開發在私人倉庫進行（共 312 個 commit），需要查看開發紀錄可另行提供存取。

---

## 功能

### Discord Bot

- **自動判斷意圖**：同一個輸入框可以記筆記、查筆記、設提醒、刪除筆記，由 Gemini 判斷要做哪一件事。判斷失敗時會請你重試，不會把訊息當成筆記硬存。
- **筆記**：文字自動分類存檔；只有幾個字的名詞會先上網查資料再補充；圖片會轉成文字重點，原圖壓縮後一起保存；也能讀 Word、Excel 附件。
- **查詢**：先給精簡條列，再依上下文追問細節；筆記裡沒有的內容可以按按鈕改為聯網查詢。
- **提醒**：用自然語言設定，例如「明天下午三點提醒我交報告」。
- **每日情報**：每天早上 8 點整理科技、AI 與台股新聞；一週至少有 3 筆筆記時產生週摘要。
- **學校信箱**：透過台科大 Mail2000（IMAP）查信、摘要，每天 20:00 播報新郵件。
- **Google 行事曆**：用 OAuth 讀取與新增行程。

### Second Brain App

| 頁面 | 內容 |
|---|---|
| 核心 | 對話式輸入（文字、照片、附件），回覆以串流顯示；今日摘要 |
| 大腦 | 瀏覽、搜尋、編輯自己的筆記 |
| 待辦 | 提醒與待辦清單，到期時推播通知 |
| 情報 | 每日新聞與週摘要 |
| 設定 | 主題、通知偏好、Google 行事曆連結 |

---

## 技術

| 項目 | 使用 |
|---|---|
| 執行環境 | Node.js 20+ |
| Bot | discord.js v14、node-cron、PM2 |
| App 前端 | React 18、Vite、three.js、motion |
| App 後端 | Vercel Serverless Functions（`app/api/`） |
| 資料庫 | Firebase Firestore（Admin SDK） |
| 登入 | Firebase Authentication（Google） |
| AI | Google Gemini（`@google/genai`；`gemini-3.1-flash-lite`，聯網查詢用 `gemini-3.5-flash-lite`） |
| 推播 | Web Push（VAPID） |
| 部署 | Bot：WispByte（拉取 GitHub repo）；App：Vercel（Root Directory 為 `app`） |

所有服務都使用免費方案，不需要綁信用卡。圖片不使用 Firebase Storage，壓縮後存在 Firestore。

---

## 專案結構

```
index.js            Bot 主程式：訊息處理、意圖路由、排程
db.js               Firestore 存取（筆記、提醒）
google-auth.js      Google OAuth token 管理
google-calendar.js  Google 行事曆
heartbeat.js        Bot 心跳紀錄
core/               Bot 與 App 共用邏輯（意圖、筆記、提醒、Gemini、推播、配額）
app/
  src/              PWA 前端
  api/              Serverless API
  test/             App 測試
test/               Bot 與 core 測試
scripts/            備份、資料搬遷、心跳檢查
firestore.rules     Firestore 安全規則
docs/final-plan.md  專案計劃書（範圍、決策、各階段步驟與測試）
```

---

## 本機執行

### Bot

```bash
npm install
cp .env.example .env   # 填入下方環境變數
npm start              # 或 pm2 start pm2.config.js
```

第一次使用 Google 行事曆時執行 `npm run generate-token` 完成授權。

### App

```bash
cd app
npm install
npm run dev
```

### 測試

```bash
node --test "test/*.test.js"        # Bot 與 core
cd app && npm test                  # App
```

---

## 環境變數

機密只放在 `.env`（本機、WispByte）或 Vercel 環境變數，不可提交到 git。完整欄位見 `.env.example`。

| 變數 | 用途 |
|---|---|
| `DISCORD_TOKEN`、`CLIENT_ID` | Discord Bot |
| `GEMINI_API_KEY` | Gemini API |
| `FIREBASE_PROJECT_ID`、`FIREBASE_CLIENT_EMAIL`、`FIREBASE_PRIVATE_KEY` | Firestore Admin SDK |
| `INBOX_CHANNEL_ID`、`QUERY_CHANNEL_ID`、`REMINDER_CHANNEL_ID`、`NEWS_CHANNEL_ID`、`EMAIL_CHANNEL_ID`、`CALENDAR_CHANNEL_ID`、`WEEKLY_CHANNEL_ID`、`AGENT_CHANNEL_ID` 等 | 各功能使用的 Discord 頻道 |
| `NTUST_USER`、`NTUST_PASS` | 台科大 Mail2000 信箱 |
| `OWNER_UID` | 擁有者的 Firebase uid，用來對應 Discord 資料 |
| `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` | Web Push |
| `GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET`、`TOKEN_ENCRYPTION_KEY` | App 的 Google 行事曆連結（Vercel） |
| `DISCORD_ALERT_WEBHOOK_URL` | Bot 離線通知（GitHub Actions） |

---

## 部署

- 推送到 `main` 會同時更新正式 Bot（WispByte）與正式 App（Vercel）。
- App 開發在 `feat/app-phase-N` 分支進行，Vercel 會為每個分支產生預覽網址；測試通過並核准後才合併到 `main`。
- GitHub Actions（`.github/workflows/heartbeat.yml`）定期檢查 Bot 心跳，離線時透過 Discord Webhook 通知。
