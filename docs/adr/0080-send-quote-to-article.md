# 0080. 反白工具列的「送到…」：畫線也能送到文章

- 狀態：採用
- 日期：2026-12-15
- 相關：[0012](0012-highlights.md)（畫線與畫線卡）、[0017](0017-reading-space-panel.md)（閱讀時旁邊的面板）；PR [#361](https://github.com/easylive1989/think-space/pull/361)（工具列）、送到文章的 PR

## 背景

「可以也有送到文章嗎？看看怎樣比較不突兀。」反白工具列本來只有四個顏色和「送到白板」。我們做了三個方案給開發者看：兩個文字按鈕並排、一個「送到…」在對話框裡選、換成兩個圖示。開發者選了「送到…」，因為工具列幾乎不變，手機上加上「刪除」也放得下。旁邊的面板開著白板時，原本一按就放進白板的快捷保留成「放進白板」。開發者也指出面板可能開著文章，所以加了「放進文章」。

## 決定與做法

- 工具列：四個顏色，再加「送到…」。面板開著能放畫線的白板時，「送到…」前面多一個「放進白板」；開著 markdown 文章、而且沒在編輯時，多一個「放進文章」。開著心智圖、HTML 或 PDF 文章，或文章正在編輯時，都不出現（`useSpacePanel().panelTakes()`）。面板裡的白板與文章都透過同一個 `PanelBoardControl` 提供這個功能，文章用的是 `putInArticle`。
- 對話框 `reader/SendQuoteDialog.tsx`（原生 `<dialog>`，取代 `SendToSpaceDialog`）：上方是「白板｜文章」的 `.segmented`，記得上次選哪個（localStorage `think.quoteTo`）。
  - 文章：只列 markdown 文章，最近改過的在前，上次送過的那篇排第一個並預選（`think.quoteArticle`）。用文章名稱搜尋（和移動對話框一樣的 combobox）。最後一個選項是「新筆記，放這段引文」：先建一篇「〈出處〉的筆記」，再把引文放進去。放進去失敗時重試會用同一篇，不會再建一篇。
  - 選取的文字和送到白板一樣，在第一次送出時才畫成畫線（顏色在對話框裡選），而且只畫一次。已經畫好的畫線就照原樣送。
- 伺服器 `POST /api/articles/<id>/highlights` `{ highlightId }`（只有擁有者能用，訪客一律同一個 401，已加進 e2e `privacy`）→ `HighlightService.putInArticle`。在同一個 transaction 裡，把畫線卡的文字寫成 markdown blockquote（`shared` 的 `quoteMarkdown`：引文加上「— [[畫線 id|出處]]」），用 `domain/article.ts` 的 `appendToArticle` 接在文章現在的內容後面，中間空一行。
  - 這是接在伺服器手上最新的內容後面，不需要送 `base`，也不會蓋掉別處的修改。正在另一個地方編輯同一篇的人，存檔時照樣會遇到版本衝突。原本的內容存成一個版本（cause `other`），可以從版本歷史還原。
  - HTML、PDF 文章回 409（`html_article`／`pdf_article`），放不下回 413 `too_long`，找不到文章回 404。
- 出處是畫線的提及：在文章裡點它，會打開原文並捲到那一段閃一下。原文右欄的「被提到」也會列出這篇。
