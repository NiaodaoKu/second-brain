# Burnish PWA 設計稿

期中報告展示用的 PWA 介面設計稿，期末依此實作。

- 線上畫布（Claude Design）：https://claude.ai/artifact/FALq7oVkbCRtujx61FVS5n
- 本資料夾的 `project/` 是畫布檔案的備份（2026-10-22 定案版），格式為 Claude Design 的 `.dc.html` 與 `canvas.json`，需在畫布中才能完整呈現。

## 設計方向：儀表 HUD

- 參考賈維斯的「對話優先」入口，有未來感但避開常見的 AI 視覺套路（紫色漸層、星星符號、發光泡泡）
- 深色為主，手機版 390×844
- 色彩：背景 `#0A0C0E`、文字 `#E6EBEE`、主色淡藍 `#AEC8FF`、琥珀 `#F0B25A`（提醒與記憶）、金 `#FFD27A`（同步大腦）
- 股市紅漲綠跌（`#F0645A` / `#4FC48A`），另加 ▲▼ 不只靠顏色區分
- 字體：IBM Plex Sans + Noto Sans TC，狀態與數據用 IBM Plex Mono

## 畫面

| 畫面 | 深色 / 淺色檔案 | 內容 |
|---|---|---|
| 01 核心 · 待命 | `Main` / `MainLight` | AI 粒子球、今日三件事、快速記錄（拍照、連結、語音）、右上設定入口 |
| 01b 核心 · 對話中 | `Chat` / `ChatLight` | 開口後的狀態；處理軌跡可收合、存檔確認與復原 |
| 02 大腦 | `Brain` / `BrainLight` | 搜尋、依類型篩選、可點開的筆記列表 |
| 02b 筆記詳情 | `Note` / `NoteLight` | 重點、原始圖片與來源、相關筆記、編輯刪除、問 Burnish |
| 03 待辦 | `Schedule` / `ScheduleLight` | 今天的提醒（完成、延後）、行事曆、需要處理的學校信件 |
| 04 每日情報 | `Briefing` / `BriefingLight` | 日期切換、週摘要入口、隔夜盤勢、AI 雷達追問、新聞標題 |
| 05 設定 | `Settings` / `SettingsLight` | 連結的服務、通知、外觀 |

### 狀態頁

| 畫面 | 深色 / 淺色檔案 | 內容 |
|---|---|---|
| S1 空狀態 · 大腦 | `BrainEmpty` / `BrainEmptyLight` | 第一次使用時引導記下第一筆（拍照、連結、說一句話） |
| S2 對話例外 | `ChatStates` / `ChatStatesLight` | 聽不懂時讓使用者選擇要做的事（不自動存成筆記）、寫入失敗可重試、思考中的載入提示 |
| S3 離線 · 核心 | `MainOffline` / `MainOfflineLight` | 頂端離線提示、顯示快取資料、訊息待連線後送出 |
| S4 推播被關閉 · 待辦 | `ScheduleNoPush` / `ScheduleNoPushLight` | 說明收不到提醒並導向設定開啟 |

待補：首次啟動引導、提醒觸發畫面。

### 核心粒子球動畫（定案）

150 顆粒子組成的球體，依前後距離調整大小與亮度；琥珀色粒子代表記憶。狀態每 2.8 秒輪播：

| 狀態 | 效果 |
|---|---|
| STANDBY 待命中 | 球面輕微起伏、慢速旋轉 |
| SENSING 感知中 | 起伏明顯變大 |
| SYNCING 同步大腦 | 一團柔光帶著發亮的粒子由下往上掃過並留下金色，掃完球體輕微放大，再淡回青色（不畫線） |
| BRIEFING 彙整情報 | 起伏最大、頻率最快，像在說話 |

狀態文字：上方英文（等寬、加寬字距、隨狀態變色），下方中文。

### 玻璃導覽列（定案）

參考 Woriva 的 liquid-navigation 改成深色版：浮動膠囊高 62px、圓角 34px、`backdrop-filter: blur(18px) saturate(1.3)`，只放圖示，選取項目用中性灰圓角底色、無描邊。WebGL 透鏡效果留到實作時移植。
