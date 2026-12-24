# 文章裡的書籤：實作計畫

設計見 [../specs/2026-11-22-article-bookmarks-design.md](../specs/2026-11-22-article-bookmarks-design.md)。每一步先寫會失敗的測試。

1. `shared/src/bookmark.ts`：`bookmarkAddress`、`bookmarkQuote`（寫）、`bookmarkOf`（讀），`shared/test/bookmark.test.ts`（來回、跳脫、`[[`、不合格式的、長度）。`markdown-text.ts` 記號那一行只留網址。
2. 伺服器：`infrastructure/web/page-preview.ts`（linkedom 讀 meta，`server/test/page-preview.test.ts`）、`parse-worker` 的 `pagePreview`、`application/bookmark-service.ts`（假的 reader 測：抓不到只有網址、圖存不了沒有圖）、`http/bookmark-routes.ts`（`server/test/http-bookmarks.test.ts`：401、400、200、空間滿了）。翻譯的 `protect`。
3. 網頁：`cards/markdown.ts` 的 blockquote renderer 畫書籤、`Bookmark` node（`parseMarkdown` 由 `ArticleQuote` 交過來、`renderMarkdown`、node view），`web/test` 的來回測試；`reader/bookmarks.ts`（貼上選單、插入、轉成文字連結）、工具列、`styles.css`。
4. e2e：`article-bookmark`、`privacy`、`export`、`trial`。CLAUDE.md、`docs/backlog.md`（如有）。
