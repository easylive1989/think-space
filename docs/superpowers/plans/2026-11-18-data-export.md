# 匯出所有資料：實作計畫（2026-11-18）

設計：[docs/superpowers/specs/2026-11-18-data-export-design.md](../specs/2026-11-18-data-export-design.md)。每個 task 都先寫會失敗的測試、看它失敗、再實作。

## Task 1：伺服器匯出文字資料

1. `domain/export.ts`：`safeName`、`uniqueNames`、`articleMarkdown`、`highlightsMarkdown`、`feedsOpml`、`readme`，加 `test/domain/export.test.ts`。
2. `shared/src/export-canvas.ts` 的 `exportElements`、`excalidrawFile`，加 `shared/test/export-canvas.test.ts`。
3. `infrastructure/export/zip-writer.ts`（STORE／DEFLATE、ZIP64、UTF-8），測試把寫出的 zip 用 Node 讀回來檢查。
4. `application/export-service.ts`：文章、白板、畫線、`books.json`、OPML、素材庫、`data.json`、README；一次一個（`export_busy`）。
5. `http/export-routes.ts`：`GET /api/export`（`requireSession`）、`GET /api/export/status`。

## Task 2：把檔案放進 zip

圖片（原圖）、影片、電子書、封面放進 `檔案/`、`書/`；白板的圖片放進 `.excalidraw` 的 `files`；讀不到的檔案寫進 README 的清單。

## Task 3：設定頁

`BackupSection.tsx` 加「匯出資料」一區與按鈕。

## e2e（情境 `export`，Paul 確認後才寫）

1. 擁有者建好資料夾裡的文章、白板（便利貼加箭頭）、畫線、書與訂閱，在「同步與備份」按「匯出所有資料」下載 zip：文章的 `.md` 在對的資料夾路徑、白板的 `.excalidraw` 有便利貼的文字、畫線、`books.json`、`feeds.opml` 都對。
2. 文章裡的圖片在 zip 裡，`.md` 連到 zip 裡的相對路徑。
3. 刪掉的白板與文章不在 zip 裡。
4. `privacy`：訪客打 `/api/export` 和其他擁有者 API 同一個 401；API token 也是 401。
5. `accounts`：別的帳號匯出只有自己的資料。

## 最後

`npm test`、typecheck、`npm run e2e -w web -- export privacy accounts`，更新 `CLAUDE.md`，請獨立的 reviewer 審整個分支。
