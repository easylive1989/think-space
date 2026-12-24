# 電子書閱讀器（書庫） 實作計畫

設計：[2026-10-31-ebook-reader-design.md](../specs/2026-10-31-ebook-reader-design.md)
分支：`claude/project-thread-a7jtay`。每個 Task 一個 commit；合併到 `main` 前先問。使用者要求依序全部做完再看，所以 A、B 兩段都在同一個分支、同一個 PR。

每個 Task 都先寫會失敗的測試、看它失敗、再實作；結束前跑 `npm test`、`npm run typecheck --workspaces --if-present`，動到畫面的 Task 再跑相關的 e2e。

## A：書庫＋PDF

### Task 0：spike（不進 PR）

- 在 `spike/ebook/` 用 Vite 8 打包 pdfjs-dist（固定版本）與 foliate-js 1.0.1：worker、cMaps、wasm 的路徑；在 CSP `script-src 'self' 'wasm-unsafe-eval'` 下開一本中文 PDF（文字層能選取）和一本直排 EPUB。
- 拿一本夾 `<script>` 的 EPUB，確認在 CSP 下 script 不會跑。
- 結果寫回設計文件的「風險」一節；有不能用的地方先回報使用者。

### Task 1：整個網站加 CSP

- `static-routes.ts` 的 HTML 回應加 `Content-Security-Policy`。
- 先寫失敗的測試：HTML 有這個 header；`/assets/*`、`/api/*` 不受影響。
- 跑**全部** e2e（含 canvas、embeds、images、perf），確認 Excalidraw、YouTube 嵌入、TipTap 都正常；有問題就照設計文件的退路改成只有書庫頁加。

### Task 2：資料與領域

- `shared/src/model.ts`：`BookRecord`、`BookLocator`、`BookProgress`、`PassageRecord`、`BookListItem`、`BookUploadResult`。
- `server/src/db/schema.ts`：migration v16（`books`、`passages`）。
- `domain/book.ts`、`domain/passage.ts`、`domain/viewer.ts` 的 `canSeeBook`。
- 先寫失敗的測試（`test/domain/`）：`bookFormatOf`（PDF、EPUB、zip 但不是 EPUB、空檔、亂碼）、5MB 上限、改名的版本衝突、標題裁切與空白標題、`recordProgress` 不動 `version`／`updatedAt`、locator 驗證（頁碼、CFI 長度、fraction 範圍）、摘錄引文裁到 2000 字、`passageLabel`。

### Task 3：repository、檔案、use case

- `infrastructure/sqlite/book-repository.ts`、`passage-repository.ts`：存檔時排進 outbox（`book`、`passage`）。（實作：書不進 `search_docs`，全域搜尋直接讀 `books` 表比對書名與作者。）
- `infrastructure/files/book-files.ts`（暫存檔再改名、串流讀取指定範圍）；`application/book-files.ts` 介面。
- `application/book-service.ts`：上傳（同 sha256 回既有的那本）、改名、封面、進度、刪除、摘錄。
- `services.ts` 組裝。
- 先寫失敗的測試：上傳後檔案與資料都在、同檔案不重複、刪除後清單沒有它、同檔案刪掉後可以再上傳、進度只動 `progress`／`read_at`、outbox 有排進去。

### Task 4：HTTP

- `http/book-routes.ts`：設計文件的整張表；`multipart/form-data` 上傳（`bodyLimit` 7MB，檔案 5,000,000 bytes），`Range`（206、`Content-Range`、不合法範圍 416）、`ETag`／304、`Content-Disposition: attachment`。
- `http/validation.ts`：上傳欄位、改名、進度、摘錄的驗證。
- 先寫失敗的測試：訪客對每個路徑都是同一個 401；超過大小 413；格式不對 415；改名衝突 409；Range 的各種情形；重建中寫入被擋。
- e2e `privacy` 加上書與摘錄的路徑、lookup、封面圖。

### Task 5：Notion

- `notion/schema.ts`：`SCHEMA_VERSION` 9，「Think Books」「Think Passages」。
- `notion/mapping.ts`、`sync-worker.ts`、`sync-store.ts`：書檔與封面只在建立頁面（或附件不同）時上傳；進度只更新屬性。
- `notion/rebuild.ts`：順序加 books、passages，重建時下載書檔與封面；`file-recovery.ts` 加書檔與書的封面。
- 先寫失敗的測試（假的 Notion API）：第一次同步上傳檔案、記進度不再上傳、刪除移到垃圾桶、重建後書與摘錄都回來（含檔案）、本機檔案不見時從 Notion 補回。

### Task 6：提及、被提到、搜尋

- `shared/src/links.ts`：`TargetKind` 加 `"book"`、`BookSummary`。
- `relations.ts`：`target` 依序找書與摘錄、書的 `mentionedBy` 含摘錄、`searchTargets` 加書；`search.ts`：`SearchResult.books`。
- `GET /api/books/:id/relations`。
- 前端：`mention-view.ts`（`mention-book`，點了開書／跳到摘錄）、`SearchResults.tsx`（「書」一區）、搜尋框。
- 先寫失敗的測試：摘錄的名稱跟著書名變、書刪了摘錄是 `deleted`、訪客是 `private`、訪客搜尋 `books` 為空、`[[` 候選的順序。

### Task 7：書庫頁與導覽

- `web/src/books/BooksPage.tsx`（lazy）：網格、空書庫的說明、上傳按鈕＋拖檔、上傳中、`⋯`（改名、刪除）。
- 上傳流程：檢查大小 → lazy 載入 pdf.js 讀書名、畫封面 → `POST /api/books`；已存過就打開那本並提示。
- `AppRibbon`、`AppTabBar`、`areas.ts`、圖示；首頁「最近」（`recent.ts`）加書。
- 先寫失敗的測試：`recent.ts` 的混排、書庫排序、大小檢查的訊息。
- e2e `books` 情境：上傳 PDF → 書庫出現封面與書名 → 改名 → 刪除；超過 5MB 的提示；首頁不會下載 pdf.js。

### Task 8：PDF 閱讀器

- `web/src/books/BookReader.tsx`（外框：工具列、目錄、被提到、手機全螢幕與點中間切換工具列）、`PdfReader.tsx`（lazy）。
- Vite plugin `web/vite-pdfjs-assets.ts`：cMaps、standard fonts、wasm、iccs 在開發時直接從 `node_modules/pdfjs-dist` 回應，build 時寫進 `web/dist/assets/pdfjs-<版本>/`（不複製進原始碼）。
- 目錄、頁碼跳轉、縮放（按鈕＋雙指）、書內搜尋、記進度（3 秒＋離開時 keepalive）、從上次的位置打開、沒有封面時補一張。
- 先寫失敗的測試：進度的節流與 keepalive、locator 與 fraction 的換算、雙指縮放的比例計算。
- e2e：中文 PDF（測試裡用 Adobe-CNS1 CMap 產生）文字層有中文；跳頁；搜尋；重新打開回到上次那頁；手機尺寸雙指縮放。

### Task 9：PDF 送到 space 與跳回摘錄

- `SendToSpaceDialog` 改成也能給書用：先 `POST /api/books/:id/passages`，再用 `buildQuoteCard` 寫便利貼（提及摘錄，名稱「書名 p.12」）。
- `?at=<摘錄 id>`：捲到那頁並標出引文；PDF 選取文字拿掉中文字之間的換行。
- 先寫失敗的測試：選取文字的整理（換行、空白）、引文卡片的內容。
- e2e：選字 → 送到 space → 打開 space 看到便利貼 → 點提及回到書的那頁且有標示；書的「被提到」列出這張便利貼。

### Task 10：效能量測、文件、審查

- `perf` 情境加：書庫 50 本 ≤ 1 秒、5MB／500 頁 PDF 第一頁 ≤ 1.5 秒、PDF 捲動 ≥ 50 fps；首頁、畫布、訪客頁面不下載 pdf.js。
- `CLAUDE.md`、`AGENTS.md`、`docs/backlog.md`（剩下的小問題）。
- 請獨立的 reviewer 審整個分支，修完再問使用者要不要合併。

## B：EPUB

### Task 11：上傳 EPUB

- 上傳流程支援 EPUB：lazy 載入 foliate-js 讀書名、作者、封面。
- e2e：上傳 EPUB → 書庫有封面與書名；不是 EPUB 的 zip 被拒。

### Task 12：EPUB 閱讀器

- `EpubReader.tsx`（lazy，和 PDF 分開的 chunk）：`<foliate-view>` 左右翻頁、鍵盤與滑動、字級、主題（亮、米色、暗）、直排照書、目錄、書內搜尋、記進度（CFI）。
- 先寫失敗的測試：字級與主題的設定存取、進度換算。
- e2e：翻頁、重新打開回到上次位置、直排的書由右往左翻、**夾 script 的 EPUB 不會執行 script**。

### Task 13：EPUB 送到 space、跳回摘錄、效能、文件、審查

- 選字送到 space（摘錄記 CFI，名稱用章節名）、`?at=` 用 `goTo(cfi)` 並用 overlayer 標示。
- `perf`：EPUB 第一頁 ≤ 1.5 秒、翻頁 ≤ 100 ms。
- 文件、backlog；獨立 reviewer 審整個分支。
