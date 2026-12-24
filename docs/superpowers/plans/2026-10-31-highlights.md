# 畫線（highlight）實作計畫

設計：[2026-10-31-highlights-design.md](../specs/2026-10-31-highlights-design.md)

- 分支：`claude/project-thread-a7jtay`。
- 每個 Task 一個 commit，全部在同一個 PR；合併到 `main` 前先問。
- 每個 Task 都先寫會失敗的測試、看它失敗、再實作。
- 結束前跑 `npm test` 與 `npm run typecheck --workspaces --if-present`；動到畫面的 Task 再跑相關的 e2e。

## A：資料與伺服器

### Task 1：共用模型

- `shared/src/model.ts`：
  - `HIGHLIGHT_COLORS`、`HighlightColor`、`ArticleLocator`、`HighlightLocator`、`HighlightRecord`、`HighlightItem`。
  - `ELEMENT_KINDS` 加 `quote`（畫線卡）。
- `shared/src/links.ts`：`HighlightSummary`、`highlightLabel`、`highlightTarget`。（`ElementSummary` 加上它、拿掉 `BookSummary` 裡關於摘錄的部分，在 Task 4 和伺服器一起改。）
- `shared/src/elements.ts`：`quoteCardContent`、`buildHighlightCard`。
  - `SHAREABLE_KINDS` 不含 `quote`。
  - `elementLabel` 的畫線卡是引文。
- 測試（`shared/test/`）：
  - 卡片文字：有書、有文章、自己打的出處、沒有出處；`[[`、`{{` 跳脫。
  - 卡片大小與位置（有 `center`、放右邊）。
  - `highlightTarget` 的四種情形。

### Task 2：資料庫與 domain

- `server/src/db/schema.ts`：v17（`highlights`、從 `passages` 複製、outbox／notion_pages 改名、寫搜尋索引）。
- `domain/highlight.ts`：`createHighlight`、`editHighlight`、`highlightLabel` 與驗證規則。
- `domain/highlight-card.ts`：`planHighlightCards`。
- `domain/repositories.ts`：`HighlightRepository` 介面。
- 測試：
  - migration：舊摘錄變成黃色畫線，id、引文、位置一樣，outbox 照常。
  - domain 的每條規則（設計第 4 節）。

### Task 3：repository、use case、HTTP

- `infrastructure/sqlite/highlight-repository.ts`：存檔時排進 outbox（`highlight`），並寫搜尋索引。
- `ElementRepository` 加一個方法：用新內容重寫一段畫線的副本。
- `application/highlight-service.ts`：
  - `list(doc)`、`search(q)`、`get`、`create`、`edit`、`remove`、`place`。
- `CanvasService.save`：
  - 接上 `planHighlightCards`。
  - `unshare` 拒絕畫線卡。
- `BookService` 與 `ReadingService` 的改名重寫畫線索引。
- `http/highlight-routes.ts`、`validation.ts`：
  - 拿掉 `/api/passages*` 和 `POST /api/books/:id/passages`。
  - `web/src/api/client.ts` 改成新的 API。
- 測試：
  - 設計第 10 節的 service 與 HTTP 測試。
  - 訪客每個路徑都是同一個 401。
  - 重建中的寫入被擋。

### Task 4：提及與搜尋

- `relations.ts`：
  - `target` 找畫線，摘要帶 `placements`。
  - 文章的「被提到」算上它的畫線。
  - `searchTargets` 加畫線、不列畫線卡。
- `search.ts`：`SearchResult.highlights`；卡片區不列畫線卡。
- `element-index.ts`：畫線卡不進索引。
- 測試：
  - 舊摘錄 id 的提及變成畫線摘要。
  - 書或文章刪掉後 label 是「已刪除」、沒有 `doc`。
  - 訪客是 `private`。
  - 搜尋順序與片段。

### Task 5：Notion

- `notion/mapping.ts`：`PASSAGE_SCHEMA` 加 `Color`、`Source`、`Version`、`Updated`，`Doc Kind` 加 `article`；`highlightToProps`、`propsToHighlight`。
- `ELEMENT_SCHEMA` 的 `Kind` 加 `quote`。
- `notion/schema.ts`：`SCHEMA_VERSION` 改成 10。
- `sync-worker.ts`、`sync-store.ts`、`rebuild.ts`：重建時 highlights 放在 elements 之前，並重寫索引。
- 測試（假的 Notion）：
  - 建立、改顏色、刪除會同步。
  - 舊頁面（沒有新屬性）重建成黃色、版本 1。
  - 重建後畫線卡的 `card_id` 還在。

### Task 6：CLI 不壞

- `think` 列出 space 時，畫線卡顯示成 `quote`（文字與顏色）。
- 改畫線卡回錯誤「畫線卡請在網站上改」。
- `card place` 拿到畫線卡時，和不能共用的元素一樣處理。
- 測試：`cli/test/` 的列出與錯誤訊息。

## B：畫面

### Task 7：畫布上的畫線卡

- `CardView` 的 `quote` 畫法、`CardKind` 加 `quote`與 `styles.css` 的顏色變數（亮色、暗色）。
- `element-mapping.ts` 認得畫線卡。
- 複製出來的畫線卡就地變成便利貼。
- 「共用卡片」面板拿掉畫線卡的「解除共用」。
- `CardSettings`：顏色（先存再 `PATCH`，然後立刻換上新內容）、打開出處。
- 測試：
  - 卡片的畫法：有出處、沒出處、訪客看到的、已刪除的出處。
  - 複製變成便利貼的判斷。
  - 改顏色的流程。

### Task 8：space 的「畫線」對話框

- 工具列按鈕。
- `HighlightDialog.tsx`：
  - 找畫線：搜尋、放進來、已在此 space、⋯ 選單。
  - 新增：引文、出處（挑書或文章＋位置／自己打字／沒有）、顏色。
  - 「編輯畫線」共用同一個表單。
- 刪除：確認時說會影響幾個 space；刪掉後把畫布上這裡的那張拿掉，並告訴 revision-watch 這是自己的寫入。
- 測試：對話框的元件測試。

### Task 9：閱讀器共用的部分

- `web/src/highlights/`：`paint.ts`、`hit.ts`、`HighlightMenu.tsx`、`HighlightList.tsx`。
- 選取時的小工具列：四個顏色＋送到 space，取代現在只有「送到 space」的按鈕。
- `SendToSpaceDialog` 改成建立畫線再放進 space。
- 右欄或抽屜的「畫線 N」分頁：
  - 書：`BookSide`。
  - 文章：`ArticleSidePanel`。
- 測試：選單、清單、送到 space 只建一次畫線。

### Task 10：文章的畫線

- `web/src/highlights/article-anchor.ts`：建立 locator、找回位置、對回 DOM。
- `ArticleView`：
  - 畫出來、點到時打開選單。
  - `?at=` 捲到那裡並閃一下。
  - 找不到的標成「原文已改」。
- 測試：設計第 10 節的文章 locator 測試（含隨機文章）。

### Task 11：PDF 的畫線

- `web/src/books/pdf-highlights.ts`：一頁的文字對回 text node，跨頁時分兩段。
- `PdfReader`：
  - 文字層畫好時畫，縮放後重畫。
  - 點到時打開選單。
  - `?at=` 改成閃一下。
- 測試：對位（跨 span、跨頁、中文換行）；`book-reader.test.tsx` 調整。

### Task 12：EPUB 的畫線

- `EpubReader`：`addAnnotation`、`draw-annotation`、`show-annotation`、改顏色、`?at=` 閃一下。
- `foliate-js.d.ts` 補型別。
- 測試：`book-reader.test.tsx` 調整。

### Task 13：搜尋頁與 `[[` 選單

- `SearchResults.tsx` 加「畫線」區（可以「加到這個 space」）。
- `mention-view.ts` 加 `mention-highlight`。
- `[[` 選單顯示畫線。
- 測試：元件測試。

## C：驗證與文件

### Task 14：e2e

- 新增 `highlights` 情境（設計第 10 節）。
- 改寫 `book-passages`、`epub-passages`。
- `privacy`、`perf` 加上畫線的部分。
- 跑全部 e2e。

### Task 15：文件

- 更新 CLAUDE.md：架構重點加「畫線」一段，書庫一段的「摘錄」改成畫線。
- 更新 `docs/cli.md`（畫線卡唯讀）與 `docs/backlog.md`（之後可做的：CLI 指令、筆記）。

### Task 16：獨立審查

- Opus 與 Fable 各審一次整個分支。
- 合併兩份結果，逐條確認後修正，再跑一次全部測試。
- 開 PR。合併前問使用者。
