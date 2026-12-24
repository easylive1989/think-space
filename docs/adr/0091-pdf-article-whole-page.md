# 0091. PDF 文章整頁就是閱讀器

- 狀態：採用
- 日期：2026-12-20
- 相關：部分取代 [docs/superpowers/specs/2026-12-05-docs-upload-design.md](../superpowers/specs/2026-12-05-docs-upload-design.md) 的 PDF 閱讀頁版面（原本照一般文章：大標題、資訊列、700px 寬的框）

## 背景

開發者問：「pdf 文章可以直接把整頁當成 pdf 閱讀器嗎，而不需要像一般文章一樣有標題」。原本 PDF 文章和一般文章一樣，上面是大標題、「PDF · N 頁、更新於、被提到」與摘要，PDF 放在 700px 寬、圓角的框裡，框有自己的捲軸，頁面本身也能捲，兩層捲軸。開發者看過 demo 後同意照建議做。

## 決定與做法

- 文件裡讀 PDF 文章時（`reader/PdfArticleView.tsx`）沒有大標題、沒有外框：文章的列（`ArticleTop`）下面直接是 PDF 的工具列，PDF 佔滿中間欄的寬與高，只有 PDF 自己捲動（`.reader-main:has(> .pdf-article)`）。
- 標題放在文章列的資料夾路徑最後（`ArticleTop` 的 `title`），手機只顯示標題。
- 「更新於、被提到幾次」縮到工具列右邊；手機不顯示，被提到照舊從側欄看。頁數就是工具列的「/ N」。
- 有摘要或逐段大意時，工具列多一個「摘要」按鈕（`aria-expanded`），按了才在 PDF 上方展開；預設收起。
- 掃描檔的提醒放在工具列下面一行。手機上 PDF 的最後一頁可以捲過浮動的分頁列。
- 白板側欄裡的 PDF 文章也沒有大標題（面板有自己的標題），不顯示「更新於、被提到」。
- e2e：`npm run e2e -w web -- docs-upload`（案例 5、9、11b、13）。
