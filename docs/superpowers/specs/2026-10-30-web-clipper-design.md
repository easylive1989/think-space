# 網頁剪輯 Chrome 擴充功能 設計

日期：2026-10-30　狀態：已實作（Task 1–5）

## 目標

像 Obsidian Web Clipper 一樣，在 Chrome 裡按一下就把**正在看的網頁**存成閱讀區的文章，取代網頁上的「存網頁文章」（＋網址）按鈕。因為內容是從瀏覽器畫面拿的，要登入、付費牆後面、要靠 JS 才畫得出來的頁面也存得到。

不做：存到 space、選資料夾、改標題、標籤、範本（Obsidian Clipper 的 templates）、上架 Chrome Web Store。

## 與使用者確認過的決定

| 題目 | 決定 |
|---|---|
| 擷取 | 在瀏覽器取得畫面上的 HTML 送到後端，由伺服器擷取正文轉成 markdown（付費牆後的內容也要存得到） |
| 擷取效果 | 盡量和 Obsidian Web Clipper 一致：用它的擷取程式庫 [Defuddle](https://github.com/kepano/defuddle)（版本固定 0.19.5）找正文並轉 markdown，不用存網址流程的 Readability＋turndown |
| 認證 | 沿用網站登入的 cookie；沒登入就顯示「先登入」連結到網站。不在擴充功能裡存 token |
| 選取片段 | 頁面上有選取文字時，可選「只存選取」或「整頁」 |
| 存到哪 | 直接存到「未分類」，不問資料夾、不改標題，按一下就存 |
| 已存過 | 同一個網址（去掉 `#`）已存過：顯示「已存過」與連結，不覆蓋 |
| 安裝 | repo 的 `extension/`，用「載入未封裝項目」安裝 |
| ＋網址按鈕 | 擴充功能能用之後才拿掉網頁上的「存網頁文章」；等介面改版合併後再做。CLI 的 `think article save`、收件匣的「儲存」不動 |

## 流程

1. 按工具列上的圖示，跳出 popup。
2. popup 用 `chrome.scripting.executeScript`（權限 `activeTab` + `scripting`）在目前分頁執行一小段程式，拿到：
   - `url`（`location.href`）、`title`（`document.title`）
   - `html`：整頁時是 `document.documentElement.outerHTML`（JS 畫完、付費牆解開後的 DOM）；只存選取時是選取範圍的 HTML（`Range.cloneContents()` 放進 `<div>`）
   - 是否有選取文字
3. 沒有選取：popup 一打開就直接存整頁。有選取：顯示「只存選取」「整頁」兩個按鈕。
4. popup 送 `POST <網站>/api/articles/clip`（`credentials: "include"`），顯示結果：
   - 201 → 「已存到未分類」＋「打開」連結（`/read/<id>`）
   - 200 `existing: true` → 「已存過」＋「打開」連結
   - 401 → 「請先登入 Think Space」＋登入連結
   - 其他錯誤 → 錯誤訊息（`no_content` 「這頁找不到正文，可以改用只存選取」、`too_large` 等）
5. 網站網址預設 `https://think.paul-learning.dev`，選項頁可改（開發與 e2e 用 `http://localhost:…`）。

## 伺服器：`POST /api/articles/clip`

- 只有擁有者能用：訪客和其他 `/api/articles*` 一樣回同一個 401。重建中一樣 503（`readOnlyWhileRebuilding` 已經涵蓋 `/api/articles/*`）。
- body：`{ url, title, html, selection?: boolean }`
  - `url`：http(s)，`pageAddress` 正規化（去掉 `#`），最長 2000
  - `title`：最長 500，空的就用擷取到的標題或網址
  - `html`：最大 5 MB（新的 `clipBodyLimit`，比 `smallBodyLimit` 大）
- **伺服器不去抓網頁**（不經過 `safe-fetch`），只處理送來的 HTML，所以沒有 SSRF 的問題。
- 擷取一樣在 `parse-worker.ts` 的 worker thread 跑（15 秒上限），新增 task `clip`：
  - 整頁（`clipPage`，`infrastructure/web/clip.ts`）：linkedom 解析，`Defuddle(document, url, { markdown: true, useAsync: false })`，和 Obsidian Web Clipper 一樣的正文判斷、標準化（標題、程式碼、註腳）與 markdown 轉換。`useAsync: false`：伺服器不因剪輯對外抓任何東西。標題用 Defuddle 的 `title`；作者與網站名（網站名只是網域時省略）照存網址流程寫成第一行斜體。
  - 只存選取（`clipSelection`）：片段包進一個 div 當 `contentSelector`，所有移除選項關掉，整段保留，一樣由 Defuddle 轉 markdown（Obsidian 是直接把選取轉 markdown，效果相同）。
  - 跳脫：程式碼裡的 `[[`、`{{` 先用 `literalText` 插入零寬空白；Defuddle 會拿掉內文的零寬空白，所以轉完再把剩下的 `[[`、`{{` 改成 `[\[`、`{\{`，頁面文字永遠不會變成提及或變色。
  - 沒有字就 `no_content`。
- 已存過：先用 `findBySourceUrl` 查，有就回 200 `{ existing: true, article }`，不擷取。
- 新文章：`newArticle`（`sourceUrl` = 正規化的網址，沒有 `folderId`＝未分類），回 201 `{ existing: false, article }`；markdown 超過 `fitsArticleBody` 回 413 `too_large`。
- use case：`ReadingService.clipArticle(input)`，和 `importArticle` 共用「查重、建文章、transaction」那段；擷取透過 `application/page-reader.ts` 旁邊新增的介面（`PageClipper`），測試給假的。
- Notion 同步、搜尋索引、提及都走一般的 `articles.add`，不用另外處理。

### 認證與 CORS

- popup 是 `chrome-extension://` 來源。manifest 的 `host_permissions` 給網站網址後：
  - 擴充功能的 fetch 不受 CORS 限制，伺服器**不用開 CORS**。
  - Chrome 把有 host 權限的擴充功能請求當成 same-site，所以 `SameSite=Lax` 的 `ts_session` cookie 會帶上（`clipper` e2e 實測通過）。
- 一般網頁不能叫擴充功能送請求，所以沒有新增 CSRF 的入口。

## 擴充功能（`extension/`）

- Manifest V3，純 JavaScript、不需要打包（不加進 npm workspaces 的 build），檔案：`manifest.json`、`popup.html`、`popup.js`、`options.html`、`options.js`、`clip.js`（注入頁面的那段，純函式方便測試）、圖示。
- 權限：`activeTab`、`scripting`、`storage`（記網站網址），`host_permissions` 只有 `https://think.paul-learning.dev/*`；選項頁改成別的網址時用 `chrome.permissions.request` 要那個網址的權限（`optional_host_permissions`）。
- `chrome://`、Chrome 線上應用程式商店、PDF 檢視器等頁面不能注入：顯示「這個頁面不能剪輯」。

## 測試

- server 單元測試（TDD）：`clipArticle` 新文章、已存過、空內容、太大、只存選取；route 層訪客 401、body 驗證、5 MB 限制；擷取的跳脫（頁面裡的 `[[`、`{{` 不會變成提及或變色）。
- 擴充功能：`clip.js`、`api.js` 在 `web/test/extension.test.ts` 用 vitest + jsdom 測。
- 抓頁面時另外拿掉畫面上看不見的元素（伺服器的 linkedom 沒有樣式，Defuddle 在瀏覽器裡本來會用 computed style 判斷），圖片換成 `currentSrc`。
- e2e（`npm run e2e -w web -- clipper`）：Playwright 用 `--load-extension` 開 Chromium，登入測試伺服器，打開一個用 JS 畫出內文的本機頁面，打開 popup，確認文章出現在未分類；未登入時顯示登入提示。
- privacy e2e 加上 `/api/articles/clip` 的訪客 401。

## 文件

- 新增 `docs/extension.md`（安裝、選項、限制），更新 `CLAUDE.md`、`AGENTS.md` 的閱讀區段。
