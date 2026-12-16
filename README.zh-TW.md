# ESJ Novel Downloader

![Stable](https://img.shields.io/github/v/release/mikoto710/esj-novel-downloader?label=stable) ![Pre-release](https://img.shields.io/github/v/release/mikoto710/esj-novel-downloader?include_prereleases&filter=v*-*&sort=semver&label=pre-release) ![License](https://img.shields.io/github/license/mikoto710/esj-novel-downloader) ![Language](https://img.shields.io/badge/language-TypeScript-blue)

[简体中文](README.md) | 繁體中文

一個適用於 **ESJZone** 的 Tampermonkey 使用者腳本。  
支援下載 **TXT / EPUB / HTML**，並適用於多種頁面類型（詳細資料頁／單章閱讀頁／論壇列表頁）。

## 功能特色

- 📚 **多格式匯出**：全本支援 TXT、EPUB 和 HTML，單章支援 TXT 和 HTML。
- 📖 **章節自選下載**：在詳細資料頁或論壇列表頁瀏覽原始目錄，勾選連續或不連續章節，依目錄順序合併匯出 TXT、EPUB 或 HTML。
- ⚡ **多執行緒擷取與接續下載**：可設定下載執行緒數，下載中斷後可利用已快取的章節接續下載。
- 🛡️ **完整性檢查與重試**：下載後檢查缺失章節和異常圖片，並自動嘗試重新擷取異常內容。
- 🔒 **密碼章節處理**：支援網站的密碼保護章節，可在全本下載期間辨識並解鎖。
- 🖼️ **匯出內容強化**：全本 EPUB / HTML 支援封面與內文插圖，EPUB 支援書籍中繼資料和標籤。
- 🧾 **下載管理**：提供快取管理與下載紀錄。

> 💡 部分擷取邏輯參考自 [ESJ-novel-backup](https://github.com/ZALin/ESJ-novel-backup)，感謝原專案作者提供設計思路。

## 支援頁面

| 頁面類型       | 支援功能                          | 連結格式範例             |
| :------------- | :-------------------------------- | :----------------------- |
| **詳細資料頁** | 🟢 全本／自選下載 (TXT/EPUB/HTML) | `.../detail/123.html`    |
| **論壇列表頁** | 🟢 全本／自選下載 (TXT/EPUB/HTML) | `.../forum/123/456/`     |
| **單章閱讀頁** | 🔵 單章匯出 (TXT/HTML)            | `.../forum/123/456.html` |

## 安裝方式

### 1. 安裝使用者腳本管理器

- [Tampermonkey](https://www.tampermonkey.net/)（建議使用）
- Violentmonkey

### 2. 安裝使用者腳本

已安裝舊版的使用者請依下方「舊使用者升級」操作，避免重複安裝。

[👉 **按一下這裡直接安裝最新版**](https://github.com/mikoto710/esj-novel-downloader/releases/latest/download/esj-novel-downloader.user.js)

也可以前往 [GreasyFork 發布頁](https://greasyfork.org/zh-CN/scripts/562046-esjzone-%E5%85%A8%E6%9C%AC%E4%B8%8B%E8%BD%BD) 或本 GitHub 儲存庫的 [Releases 頁面](https://github.com/mikoto710/esj-novel-downloader/releases) 手動下載。

### 3. 舊使用者升級

在 Tampermonkey 管理面板對原有腳本執行「檢查更新」，請勿解除安裝或重新安裝。使用其他管理器時先備份，並確認更新原有項目；若已重複安裝，停用新副本，保留原有項目更新。

## 使用方式

### 全本與自選下載

1. 在小說詳細資料頁或論壇列表頁按「下載」。
2. 選擇「全本下載」，或使用「自選章節」勾選所需章節；可修改檔案名稱。
3. 按「開始下載」或「下載所選 N 項」，完成後選擇 TXT、EPUB 或 HTML 匯出。

> 目前頁面已有成功結果時，可在下載視窗按「再次匯出」。

### 單章匯出

在單章閱讀頁上方，按下載箭頭可匯出 TXT，按程式碼圖示 `</>` 可匯出保留排版的 HTML。

### 映射字型章節

部分章節使用特殊字型。HTML 和 EPUB 預設使用「嵌入原字型」，可保留網頁上的字形。需要複製或搜尋內文時，可在匯出視窗為本次匯出選擇「還原為文字（實驗）」。首次還原時可線上下載字庫，也可從檔案匯入本版字庫 ZIP。下載失敗時可複製本版下載網址。

這類章節匯出的 TXT 是校對稿，疑字以 `□` 標示。批次匯出時，如果有章節無法還原，可以儲存包含全部所選章節的 EPUB，也可以檢視將略過的章名，確認後匯出其餘章節的 TXT。

### 腳本設定

在小說詳細資料頁或論壇列表頁，按「下載」旁的齒輪開啟設定。

| 設定項目         | 用途                                                                       |
| ---------------- | -------------------------------------------------------------------------- |
| 下載執行緒數     | 同時下載的章節數，可設為 1–10，預設為 5。                                  |
| 介面語言         | 跟隨網站，或手動選擇簡體中文、繁體中文。僅影響腳本介面。                   |
| 下載內文插圖     | 在 EPUB 和 HTML 中保留內文插圖。開啟後下載時間較長，檔案也較大。           |
| 產生 EPUB 標籤頁 | 在 EPUB 中單獨列出作品標籤。關閉後仍可在書籍資訊中查看標籤。               |
| 批次下載相容模式 | 批次擷取章節時顯示未登入，可開啟後重試。預設關閉。                         |
| 映射字型         | 在「字型設定」選擇 HTML 和 EPUB 預設匯出方式，下載、匯入、更新或移除字庫。 |
| 下載快取         | 檢視已快取的書籍與章節，或清除指定書籍的快取。                             |
| 下載紀錄         | 檢視、篩選或清除過去的匯出紀錄。                                           |
| 診斷與回饋       | 按「診斷紀錄」查看任務狀態與錯誤資訊。                                     |

### 問題回報

遇到問題時，可在錯誤視窗或「腳本設定 → 診斷與回饋 → 診斷紀錄」複製摘要或下載診斷檔案。回報時請附上操作步驟與實際結果，分享前請檢查其中的書名、章節名稱及連結。

## 已知問題

- 使用映射字型的章節，嵌入原字型後可正常閱讀，但複製、搜尋或朗讀的文字可能與畫面不同。使用實驗性文字還原時，內文可能有錯字。
- 如果舊版匯出的章節出現亂碼，請更新腳本，在「下載快取」中清除該書的快取，再重新下載。
- 下載進度儲存在目前的瀏覽器中。清除網站資料、更換瀏覽器設定檔或關閉無痕視窗後，可能無法接續原本的進度。

## 開發與建置

建議使用 **Node.js 22** 的最新修補版本。

```bash
# 1. 安裝相依套件
npm ci

# 2. 開發模式：監聽檔案變更並自動建置
npm run watch

# 3. 使用 Prettier 格式化原始碼、測試與文件
npm run format

# 4. 執行型別檢查並快速產生本機開發用 userscript
npm run build:fast

# 5. 完整檢查並產生 userscript（提交前執行）
npm run build
```

產物位於 `dist/esj-novel-downloader.user.js`。

開發命令與規範見[貢獻指南](CONTRIBUTING.md)，模組職責見[架構說明](docs/architecture.md)，驗證情境見[測試指南](docs/testing.md)。
