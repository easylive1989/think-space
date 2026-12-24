# 文件裡上傳 PDF 與 HTML（2026-12-05）

Paul 的要求：「讓文件中也可以上傳 PDF 或不啟用 js 的 html」。設計討論在 Claude Doc（Paul 回「Ok」，照建議做 Task 1–3）。

## 範圍

- **Task 1 HTML**：目錄樹的「新增」與資料夾 ⋯ 有「上傳 PDF 或 HTML…」，桌機也可以把檔案從桌面拖到資料夾上。HTML 檔在瀏覽器讀成文字，用既有的 `POST /api/articles`（`format: "html"`）建立，所以伺服器照舊用 `cleanHtml` 清過（script、`on*` 都拿掉），閱讀照舊是沒有 `allow-scripts` 的 iframe。名稱是 HTML 自己的 `<title>`／`<h1>`，沒有就用檔名。最多 8 MiB。
- **Task 2 PDF 文章**：`articles.format = "pdf"`，檔案另外存。
- **Task 3 PDF 文章的畫線**：和電子書的 PDF 一樣用 pdf 的 locator。

## 資料（schema v59）

- `pdf_files`（`id`、`bytes`、`sha256`、`created_at`）：檔案在 `FILES_DIR/pdfs/<id>.pdf`，insert trigger 排進 `file_backups`（kind `pdf`，R2 `files/pdfs/<id>.pdf`），檔案不見時從 R2 補。同一個 sha256 只存一份。
- `articles.pdf_id`：這篇文章的 PDF。`body` 是瀏覽器讀出的每一頁的字，頁與頁之間是 `\f`（`shared/src/pdf-text.ts` 的 `PDF_PAGE_BREAK`），給搜尋、問 AI、文章卡的說明、`[[` 候選；最多約 3.9 MB（`fitPdfWords` 先放整頁，最後一頁切到放得下）。
- `article_pdf_places`：讀到哪（`{ page, offset }`），跨裝置，最後寫的為準，不動 `version`。
- 檔案最多 50 MB（`PDF_ARTICLE_MAX_BYTES`），伺服器只看開頭 1024 bytes 裡有沒有 `%PDF-`（`domain/pdf.ts`），**不解析 PDF**。

## API

- `POST /api/pdfs`（multipart：`file`、`title`、`words`、`folderId?`）→ 201 `{ article, existing: false }`；同一個檔案已經是某篇文章 → 200 `{ article, existing: true }`。只有擁有者（訪客同一個 401、只讀 token 403），過 `withinQuota`（413 `quota_exceeded`）。
- `GET /api/pdfs/<id>`（`?name=` 下載的檔名）：只有擁有者，其他一律和不存在一樣 404；支援 `Range`、`ETag`。
- `PUT /api/articles/<id>/place`：讀到哪。
- 改標題（`PATCH` 帶 `title` 與 `base`）、搬資料夾、刪除照一般文章；內文不能改（PDF 文章沒有編輯）。

## 畫面

- 目錄樹的 PDF icon；閱讀頁是 `reader/PdfArticleView.tsx`（lazy 的 `PdfReader`，帶 `fileUrl`）：頁碼、縮放、Ctrl/⌘+F 書內搜尋、「下載 PDF」、「PDF · N 頁」；大綱放進右欄的「大綱」；沒有字的（掃描檔）上方寫「這個 PDF 沒有可以選取的文字…」。手機符合寬度。（2026-12-20 起整頁就是閱讀器、沒有大標題，見 [ADR 0091](../../adr/0091-pdf-article-whole-page.md)）
- 唯讀：⋯ 有「改標題…」（`RenameDialog`）、移到資料夾、刪除；沒有編輯、AI 生成、翻譯。旁邊的面板也能讀。
- 上傳時上方一列「上傳中…」，完成後打開最後一篇；失敗的一個一個說原因（太大、不是 PDF、打不開、空間已滿、離線）；已經在的寫「這個 PDF 已經在文件裡了：《標題》」。
- 試用版沒有上傳入口。

## 垃圾桶、匯出、隱私、效能

- 垃圾桶：永久刪除時，沒有別的文章用到的 PDF 一起刪（`file_drops`）。容量算進去。
- 匯出：`文章/<資料夾>/<標題>.pdf`，`data.json` 帶文章。
- 隱私：訪客打 `/api/pdfs/*` 一律 404、上傳 401，只讀 token 上傳 403。
- 效能：首頁、畫布、markdown 文章不下載 pdf.js；5 MB 500 頁的 PDF 文章第一頁 ≤ 1.5 秒（量到約 1.05 秒）。

## e2e

- `docs-upload`：案例 1–13（HTML 上傳、資料夾 ⋯ 與拖曳、搜尋、拒收、PDF 上傳與閱讀、搜尋 PDF 的字、重複上傳、讀到哪、改名搬移垃圾桶、文章卡、問 AI、掃描檔、手機）。
- `pdf-highlights`（案例 15）、`accounts`（案例 14：空間已滿）、`privacy`、`export`、`perf`、`trial`。
