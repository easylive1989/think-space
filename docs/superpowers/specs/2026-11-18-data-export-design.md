# 匯出所有資料（2026-11-18）

Paul 的要求：「在設定中加入資料匯出功能，讓使用者在想退平台的時候可使用」。格式是 Paul 2026-11-18 在決定卡上選的「打得開的檔案加 data.json」。

## 目標

- 擁有者在「設定 › 同步與備份」按一下，下載一個 zip，裡面是**離開 Think Space 也打得開**的檔案，加上一份完整的 `data.json`。
- 每個帳號只匯出自己的資料（請求的主機決定帳號，和其他 API 一樣，route 不知道有帳號）。
- 大帳號也不會吃光記憶體：伺服器邊讀邊寫 zip、邊送出（streaming），檔案從磁碟串流。

不做：匯入（另一個功能）、排程匯出、寄信、只匯出一部分、HTML 文章轉 markdown。

## zip 的內容

zip 的名字 `think-space-<YYYY-MM-DD>.zip`（台北的日期）。路徑裡的名字用 `domain/export.ts` 的 `safeName` 處理：拿掉 `/ \ : * ? " < > |` 與控制字元、前後空白與 `.`，最多 80 字，空的寫「未命名」；同一個資料夾裡重名的加 ` (2)`、` (3)`（`uniqueNames`）。

```
think-space-2026-11-18/
  README.md                 這是什麼、每個資料夾放什麼、匯出的時間
  文章/
    未分類/<標題>.md
    <資料夾>/<子資料夾>/<標題>.md
    <資料夾>/<標題>.html    HTML 文章照原樣（清過的 HTML）
  白板/<白板名稱>.excalidraw
  畫線/<書名或文章標題>.md   一個出處一個檔案；手打出處的畫線在「手動畫線.md」
  書/books.json             書的資訊（沒有檔案的書與連著的電子書）
  書/<書名>.pdf|.epub        電子書檔
  訂閱/feeds.opml            RSS 訂閱（含分組）
  素材庫/library.excalidrawlib
  檔案/<file id>.<副檔名>     圖片（網站顯示的 WebP，伺服器不留原圖）、影片、封面
  data.json                 完整的原始資料
```

### 文章（`.md`）

- 開頭是 YAML front matter：`title`、`id`、`source`（`source_url`）、`audio`、`created`、`updated`、`published`、`summary`、`public`。
- 內文照存的 markdown，但：
  - 圖片與影片的 `/api/files/<id>/display`、`/api/videos/<id>` 改成 zip 裡的相對路徑（`../../檔案/<id>.webp`）。
  - 提及 `[[id|文字]]`：指到 zip 裡有檔案的文章或白板時，改成 `[文字](相對路徑)`；其他（卡片、書、畫線、找不到的）只留文字。顏色 `{{red|文字}}` 只留文字。跳脫照 markdown。
- HTML 文章存成 `.html`，內容照存的（清過的、沒有 script）。

### 白板（`.excalidraw`）

- 標準的 Excalidraw 檔（`{ type: "excalidraw", version: 2, source, elements, appState, files }`），在 excalidraw.com 與 Obsidian 的 Excalidraw 外掛都打得開。
- Excalidraw 原生元素（圖形、文字、箭頭、框、線）照原樣。
- 我們自己的元素換成原生的（`shared/src/export-canvas.ts` 的 `exportElements`，跟 `elements.ts` 放在一起）：
  - 便利貼、畫線卡：同位置、大小的圓角矩形（底色照便利貼色）加綁在裡面的文字（卡片的純文字：`sticky-doc` 已經是純文字，提及只留顯示文字，顏色只留字）。
  - 嵌入：矩形加文字「標題＋網址」，元素的 `link` 是那個網址。
  - 白板卡：矩形加文字「白板：<名稱>」。
  - 圖片：原生 `image` 元素，圖片放進 `files`（dataURL，用 display 版，和畫布上看到的一樣）。
- 箭頭綁到被換掉的卡片時，綁定照舊（換出來的矩形用卡片原本的 id）。

### 其他

- 畫線（`.md`）：一段一個引言區塊，下面寫顏色、位置（`where`）與時間。
- `books.json`：`listed_books` 的欄位加上電子書檔在 zip 裡的路徑、讀到哪。
- `feeds.opml`：OPML 2.0，分組是外層的 `outline`。
- `data.json`：`{ exportedAt, schema, spaces, groups, elements, folders, articles, highlights, books, ebooks, feeds, feedGroups, inbox, library, files, videos }`，照 repository 讀出來的 record（已刪除的不列）。**不含**：session、API token、OAuth 連線、AI 的對話（`ai_jobs`）、最近觀看、`meta` 裡的設定。

### 不出現在 zip 裡的

刪掉的白板、元素、文章、書（軟刪除的）、刪掉的檔案；Notion、閃卡、統計、新聞等已經沒人讀寫的表；任何密碼、token、key。

## API

`GET /api/export`：
- 只有擁有者用瀏覽器登入（session cookie，`requireSession`）。訪客、API token、`THINK_API_TOKEN`、connector 一律同一個 401（匯出等於一次拿走所有東西，token 外洩時不要變成一鍵帶走）。
- 回 `application/zip`、`Content-Disposition: attachment; filename="think-space-<日期>.zip"`、`Cache-Control: no-store`，chunked 串流（不先算長度）。
- 同一個帳號同時只跑一個（第二個 409 `export_busy`）。
- 中途讀檔失敗（檔案不見、R2 補不回來）：跳過那個檔案，寫進 `README.md` 最後的「沒有匯出的檔案」清單，不中斷。

## 分層

- `domain/export.ts`：純函式，`safeName`、`uniqueNames`、文章的 front matter 與內文改寫（`articleMarkdown`）、畫線的 md、OPML、README。用單元測試測。
- `shared/src/export-canvas.ts`：白板元素換成原生 Excalidraw（畫布的資料格式在 shared）。
- `application/export-service.ts`：`ExportService.write(sink)`，依序讀 repository、呼叫 domain 產生內容，把每個檔案交給 `application/export.ts` 的 `ZipSink`（`addText(path, text)`、`addFile(path, stream)`）。不知道 zip 的格式。
- `infrastructure/export/zip-writer.ts`：`ZipSink` 的實作。用 Node 內建的 `zlib` 自己寫 zip（STORE 給已經壓過的圖片、影片、PDF、EPUB，DEFLATE 給文字；整個 zip 超過 4GB 時加 ZIP64 的紀錄，單一檔案不超過 4GB；UTF-8 檔名旗標），不加新套件。
- `http/export-routes.ts`：組 `ReadableStream` 回給 Hono。

## 畫面

「設定 › 同步與備份」最下面加一區「匯出資料」：說明「把所有白板、文章、畫線、書與檔案打包成一個 zip，在別的工具也打得開」、按鈕「匯出所有資料」。按下用一般的下載（`<a href="/api/export" download>`），瀏覽器自己顯示下載進度；按了之後按鈕寫「正在準備下載…」幾秒。409 時（另一個分頁正在匯出）瀏覽器會下載到錯誤的 JSON，所以先 `HEAD /api/export` 不行；改成按鈕先打 `GET /api/export/status` 看是不是忙，忙就寫「已經在匯出了，請等它下載完」。

## 測試

單元測試：`safeName`、`uniqueNames`、`articleMarkdown`（圖片、影片、提及、顏色的改寫）、`exportElements`（便利貼、畫線卡、嵌入、白板卡、圖片、箭頭綁定）、OPML、zip writer（用 `unzip -t` 等級的檢查：Node 讀回來的中央目錄、CRC、UTF-8 名稱、大檔案）。

e2e（Paul 確認後才寫）：見實作計畫。
