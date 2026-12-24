# 0057. 文章裡嵌入白板

- 狀態：採用
- 日期：2026-11-27
- 相關：設計文件 [2026-11-27-article-board-embed-design.md](../superpowers/specs/2026-11-27-article-board-embed-design.md)（[`87fcb0bc`](https://github.com/easylive1989/think-space/commit/87fcb0bc)，2026-11-27）

## 背景

白板要能用 embed 的方式放在文章裡。

## 決定與做法

**文章裡的白板（2026-11-27，開發者的要求：白板用 embed 的方式放在文章中）：**
- 文章的 markdown 寫 `> [!BOARD] [[<白板 id>|]]`（一行的引言，`shared/src/board-embed.ts`；不完全符合的是一般引言）：裡面是沒有名稱的提及，所以白板的「被提到」列出文章、名稱與類型照 `lookup` 畫。五種白板都可以。入口只在文章編輯器的 `[[`：白板那一列的「嵌入」或 Shift+Enter（`mention-suggest.ts` 的 `embedBoards`、`cards/board-embed-node.ts` 的 `BoardEmbedNode`，編輯器裡是一行「類型 名稱」與「轉成提及」「移除」）。
- 閱讀（只有擁有者）：`cards/markdown.ts` 畫成空的 `.board-embed[data-board-embed]`，`ArticleView` 用 portal 放 `reader/BoardEmbed.tsx`（封面或類型的示意圖、類型、名稱、「展開」「打開白板」；刪除的寫「已刪除的白板」，看不到的與不存在的一樣寫「找不到這個白板」、什麼都打不開）。**只能看**：「展開」才載入 `<iframe src="/embed/<id>">`（高 480px，手機 420px，可全螢幕），裡面是 `embed/EmbedBoard.tsx`：`SpaceRoute` 包在 `ViewOnly`（擁有者看到的唯讀畫面；訪客是「找不到這個白板」）、沒有導覽列；框裡的提及與連結用 `postMessage({ type: "think:open" })` 請文章頁打開（只收那個 iframe、同 origin、站內路徑，`embed/embed-messages.ts`）。**打開文章不下載任何白板的程式，展開時只下載那一種**（e2e `perf`）。畫線不算白板卡上的字（`article-anchor.ts`）。
- 搜尋、大綱不出現，翻譯整行保護，匯出是 `> [!BOARD] [白板名稱](../../白板/<名稱>.excalidraw|.md)`（沒有名稱的提及用檔名）。
- e2e：`npm run e2e -w web -- article-board`，隱私在 `privacy`、`export`、`perf`。設計見 [docs/superpowers/specs/2026-11-27-article-board-embed-design.md](../superpowers/specs/2026-11-27-article-board-embed-design.md)。
