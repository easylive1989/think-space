# 0047. 引言的顏色與書籤

- 狀態：採用
- 日期：2026-11-22
- 相關：設計文件 [2026-11-22-quote-colors-design.md](../superpowers/specs/2026-11-22-quote-colors-design.md)（[#213](https://github.com/easylive1989/think-space/pull/213)，2026-11-22）；設計文件 [2026-11-22-article-bookmarks-design.md](../superpowers/specs/2026-11-22-article-bookmarks-design.md)（[#215](https://github.com/easylive1989/think-space/pull/215)，2026-11-22）

## 背景

引言要能分類上色；網址要能畫成像 Notion 的書籤卡。

## 決定與做法

- 引言的顏色（2026-11-22，開發者的要求，選了 GitHub 的提示格式）：引言第一行只寫 `[!NOTE]`（藍）、`[!TIP]`（綠）、`[!IMPORTANT]`（紫）、`[!WARNING]`（黃）、`[!CAUTION]`（紅），沒有是預設的灰（`shared/src/quote-color.ts`）；只有記號、後面沒有內容的照字顯示。畫面（`cards/markdown.ts` 的 blockquote renderer、`coloredQuote`）拿掉那一行、畫成 `<blockquote class="quote-<顏色>" data-quote>`（`styles.css` 的 `--quote-*`），閱讀檢視、編輯器、訪客一樣；編輯器的 `ArticleQuote`（Blockquote 加 `color`，`setQuoteColor`），工具列游標在引言裡時有「引言顏色」。搜尋與大綱不出現記號（`markdown-text.ts`），翻譯的 `protect` 把那一行換成佔位符，匯出原樣保留（GitHub、Obsidian 也有顏色）。e2e 在 `article-editing`。設計見 [docs/superpowers/specs/2026-11-22-quote-colors-design.md](../superpowers/specs/2026-11-22-quote-colors-design.md)。

- 書籤（2026-11-22，開發者的要求：「像 Notion 的 bookmark」）：文章裡的網址可以是文字連結或一張卡（左邊圖，右邊標題、兩行說明、解碼後的網址，整張在新分頁開；窄的時候圖在上）。存成一段特殊的引言（`shared/src/bookmark.ts`：第一行 `[!BOOKMARK] <網址>`，之後依序是圖 `![](/api/files/<id>/display)`、粗體標題、一行說明，都可以沒有；標題與說明跳脫 markdown，所以不會變成提及、變色；網址裡 markdown 會吃的字元百分比跳脫；不合格式的就是一般引言），GitHub、Obsidian、匯出、CLI、connector 都照讀。畫面：`cards/markdown.ts` 的 blockquote renderer 畫 `<a class="bookmark" data-bookmark target="_blank">`，編輯器是 `cards/bookmark-node.ts` 的 `BookmarkNode`（`ArticleQuote.parseMarkdown` 交過來；node view 有「轉成文字連結」「移除」）。入口：在空的一行貼上網址（`reader/bookmarks.ts` 的 `pasteLink`）先照舊放成連結、旁邊跳「文字連結／書籤」；工具列「連結」小框的「書籤」。放進去先只有網址，`POST /api/bookmarks/preview`（`{ url }` → `Bookmark`，只有擁有者，訪客同一個 401；`application/bookmark-service.ts`，`infrastructure/web/page-preview.ts` 在 `parse-worker` 裡讀 `og:*`、`twitter:*`、`<title>`、`description`）回來再補上（不進復原紀錄）；抓網頁與圖走 `safe-fetch.ts`，圖經 `processImage` 存成一般的 `files`（`reserveUpload`，空間滿了就沒有圖），網頁抓不到就只有網址；伺服器不改文章。搜尋只留網址那一行的網址，翻譯的 `protect` 把記號那一行整行保護。試用版沒有書籤（API 404、畫面沒有入口）。e2e：`npm run e2e -w web -- article-bookmark`，隱私在 `privacy`、`export`、`trial`。設計見 [docs/superpowers/specs/2026-11-22-article-bookmarks-design.md](../superpowers/specs/2026-11-22-article-bookmarks-design.md)。
