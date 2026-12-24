# 引言的顏色：實作計畫

設計見 [../specs/2026-11-22-quote-colors-design.md](../specs/2026-11-22-quote-colors-design.md)。每步先寫會失敗的測試。

1. `shared/src/quote-color.ts`：`QUOTE_COLORS`、`QUOTE_MARKS`、`quoteColorOf(line)`、`quoteMark(color)`；`shared/test/quote-color.test.ts`。
2. `renderMarkdown`：blockquote renderer；`web/test/markdown.test.ts`（記號拿掉、class、不是第一行或後面有字的不算、DOMPurify 留下 class 與 data-quote）。
3. 編輯器：`QuoteBlock`（Blockquote.extend，`color` attribute、parse/renderMarkdown、parseHTML）；`roundTripMarkdown` 的單元測試（每個顏色、巢狀、沒有顏色的不變）。
4. 工具列：新 icon、「引言顏色」選單；`styles.css` 的 `--quote-*` 與 `.quote-*`。
5. `markdownAsText`：記號行變空；`shared/test/markdown-text.test.ts`。
6. `protect`：記號換成佔位符；`server/test/domain/translation.test.ts`。
7. 匯出的單元測試。
8. e2e：`article-editing` 的 5 個案例。
9. CLAUDE.md 加一段；跑 typecheck、單元測試、相關 e2e。
