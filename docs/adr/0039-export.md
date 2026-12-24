# 0039. 匯出所有資料

- 狀態：採用
- 日期：2026-11-18
- 相關：設計文件 [2026-11-18-data-export-design.md](../superpowers/specs/2026-11-18-data-export-design.md)（[`5675bab7`](https://github.com/easylive1989/think-space/commit/5675bab7)，2026-11-18）

## 背景

讓想離開平台的人帶走資料。

## 決定與做法

**匯出所有資料（2026-11-18，開發者的要求：讓想離開平台的人帶走資料）：**
- 「設定 › 同步與備份」最下面的「匯出資料」區（`web/src/pages/ExportSection.tsx`）：「匯出所有資料」先打 `GET /api/export/status`（`{ busy }`，忙就說「已經在匯出了」），再用一般的下載打 `GET /api/export`（`http/export-routes.ts`），瀏覽器自己顯示進度。
- `GET /api/export`：`application/zip`、`think-space-<台北日期>.zip`、`no-store`，邊打包邊送（`ReadableStream` 有背壓，瀏覽器取消下載就停）；同一個帳號一次一個（409 `export_busy`）。只有 session（`requireSession`）。
- zip 的內容（`application/export-service.ts`，規則在 `domain/export.ts`）：`文章/<資料夾>/…/<標題>.md`（YAML front matter、圖片與影片改成相對路徑、提及到文章或白板改成連結、其他提及與顏色只留字；`未分類/` 放沒有資料夾的；HTML 文章是 `.html`）、`白板/<名稱>.excalidraw`（`shared/src/export-canvas.ts`：便利貼、畫線卡、嵌入、白板卡換成同 id 的圓角矩形加綁在裡面的文字，箭頭照樣綁著；圖片放進 `files`）、`畫線/<書名或標題>.md`（手打出處的在 `手動畫線.md`）、`書/books.json` 與電子書檔、`訂閱/feeds.opml`、`素材庫/library.excalidrawlib`、`檔案/<id>.webp|mp4|webm`（用到的圖（顯示版）、影片、封面）、`data.json`（白板、元素、資料夾、文章、畫線、書、電子書、訂閱、收件匣、素材庫）、`README.md`（讀不到的檔案列在最後）。名稱用 `safeName`，同一個資料夾重名加「 (2)」（`PathBook`）。刪掉的都不在裡面。
- zip 自己寫（`infrastructure/export/zip-writer.ts`：data descriptor、UTF-8 檔名、文字 DEFLATE、檔案 STORE、超過 4GB 用 ZIP64），不加套件。use case 只認得 `application/export.ts` 的 `ZipSink`、`ExportFiles`（route 從磁碟讀，不在就從 R2 補）。
- e2e：`npm run e2e -w web -- export`，隱私在 `privacy`、多帳號在 `privacy`。設計見 [docs/superpowers/specs/2026-11-18-data-export-design.md](../superpowers/specs/2026-11-18-data-export-design.md)。
