# 0066. 書庫與畫線給 CLI 與 connector（伺服器讀書的內容）

- 狀態：採用
- 日期：2026-12-05
- 相關：設計文件 [2026-12-05-books-highlights-cli-mcp-design.md](../superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md)（[#296](https://github.com/easylive1989/think-space/pull/296)，2026-12-05）

## 背景

讓 Claude 讀書、畫線、把畫線整理成心智圖。

## 決定與做法

**書庫與畫線給 CLI 與 connector（2026-12-05，開發者的要求：讓 Claude 讀書、畫線、把一本書的畫線整理成心智圖）：**
- 伺服器讀書的內容（推翻以前的「不解析書」，開發者同意）：一律在 `parse-worker.ts` 的 worker thread 跑（`bookText`、`epubCfi`，90 秒）。PDF 用 pdfjs-dist 6.4.299 的 legacy build（不跑 PDF 的 script、不載字型，cMaps 從 `node_modules`），一頁一段、PDF 的大綱是目錄（`infrastructure/books/pdf-text.ts`）；EPUB 用自己的 zip 讀法（`zip-read.ts`，一個檔最多 20 MB、合計 100 MB）與 linkedom 照 XML 讀，一章一段、nav 或 NCX 是目錄，拿掉 script 等和閱讀器一樣的東西（`epub-text.ts`），CFI 用 foliate-js 的 `epubcfi.js` 算（和瀏覽器的一樣）。讀出來的字快取在 `FILES_DIR/books/<id>.text.json`（`ebook-texts.ts`，use case 只認得 `application/book-texts.ts` 的 `BookTexts`）。規則在 `domain/book-text.ts`（`readParts`、`findAll`、`findQuote`：空白不算），`application/book-reading.ts` 的 `text`、`locate`（引文找到位置：PDF `{ page, offset }`、`where` 是 `p.N`；EPUB 是 CFI、`where` 是章名；文章是 `ArticleLocator`）。
- API：`GET /api/books/<電子書 id>/text?from=&at=&max=&find=`（`{ book, unit: "page"|"chapter", total, toc, parts, next }`，`find` 是 `{ matches }`；沒有電子書檔 404，掃描的 PDF 422 `no_text`、打不開 422 `book_unreadable`、忙 503 `busy`；只有擁有者，訪客同一個 401，只讀 token 可以讀）；`POST /api/highlights` 多 `locate: true`、`near`（伺服器找引文；找不到 422 `quote_not_found`、跨兩章 422 `quote_spans_chapters`、收件匣的文章 409 `article_in_inbox`）。
- connector：只讀的 `read_book`（書的 id、`ebook.id` 或完整書名，`mcp/common.ts` 的 `findEbook`），`list_highlights` 也收書名；寫入的 `add_highlights`（一次最多 50 條、全部一起建立，有一條不行就都不建；**新增的，直接建立**，不是提議；回答帶 `mention`）；`add_to_space` 的 `{ type: "highlight", highlight }` 放畫線卡（`SpaceDraft.addHighlight`，**改既有的白板，所以是提議**：新的畫線卡帶 `customData.highlight`，`domain/highlight-card.ts` 的 `planQuoteCards` 收下活著、這個白板還沒有的畫線的卡，`CanvasService` 存好後設 `card_id`；提議的 `after` 由 `board-writes.ts` 的 `proposedInput` 補回記號）。心智圖不收畫線卡，節點的字寫 `[[畫線 id|…]]` 提及。改、刪畫線照舊只在網站。
- CLI：`think books`、`think book read`、`think highlights`、`think highlight add`（找不到 exit 1）、`think highlight place`（預設提議、`--yes` 直接寫），`apply` 的 `{"op":"add","type":"highlight",…}`。
- e2e：connector 在 `connector`、CLI 在 `cli`、隱私在 `privacy`。設計見 [docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md](../superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md)。
