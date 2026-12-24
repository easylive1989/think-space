# 文章裡的數學公式（2026-11-30）

Paul 的要求：「文章內可以寫數學公式嗎」，想支援 `\sqrt{a}` 這種寫法、要顯示根號。

## 格式（Paul 確認）

LaTeX 寫在 `$` 裡，和 GitHub、Obsidian 一樣（匯出到那邊照樣顯示）：

- 行內：`$\sqrt{a}$`，在句子中排版。
- 獨立一行置中：一個區塊以 `$$` 開頭、`$$` 結尾（`$$x$$` 一行，或 `$$` 換行 … 換行 `$$`）。
- 規則（`shared/src/math.ts`）：開頭的 `$` 後面不是空白、結尾的 `$` 前面不是空白、後面不是數字，中間不換行、不是空的；`\$` 是一般的錢號。所以 `$100 和 $200` 不是公式。程式碼（行內與區塊）裡的不算。
- 沒有 `$` 的 `\sqrt{a}` 是一般文字。
- 只有文章；便利貼、卡片之後再說。

## 畫法

- 用 [Temml](https://temml.org)（LaTeX → MathML，MIT，版本固定）。輸出是瀏覽器原生的 MathML Core（Chrome 109+、Safari、Firefox），**不用字型檔、CSS、CDN**；`trust` 關著（沒有 `\href`、`\htmlClass`），輸出再經 DOMPurify。
- **只在文章有公式時才 lazy 載入 Temml**（照 highlight.js 的做法：`cards/math-loader.ts`，`ArticleView` 的 `useMathRenderer`）。首頁、畫布、訪客頁、沒有公式的文章都不下載（e2e `perf`、`bundle-boundaries`）。還沒載入前顯示原文。
- `renderMarkdown` 的 marked 加 `math`（inline）與 `mathBlock`（block）兩個 extension，畫成 `<span class="math" data-math="inline">`／`<div class="math math-block" data-math="block">`；寫錯的（Temml 丟錯）是 `.math-error` 的紅字原文，滑過看錯誤。
- 畫線不算公式裡的字（`article-anchor.ts` 的 `NOT_WORDS`），所以公式載入前後畫線的位置一樣。

## 編輯器

- TipTap 的 `mathInline`（inline atom）與 `mathBlock`（block atom），`markdownTokenizer` 用同一套規則，存回 `$…$`、`$$…$$`（一行的照一行）。
- 工具列「公式」（∑）：小框裡打 LaTeX、選「行內／獨立一行」、即時預覽，「套用」放進去或改選到的公式，「移除」拿掉。點文章裡的公式就打開同一個小框改它。
- 直接打 `$\sqrt{a}$`（打到結尾的 `$`）變成公式。

## 周邊

- 搜尋、大綱：照舊是原文（不出現 HTML）。
- 翻譯：`protect` 把行內與區塊公式整段換成佔位符，不翻。
- 匯出：markdown 原樣，`$\sqrt{a}$` 保留。

## e2e（Paul 確認）

新情境 `article-math`：閱讀時根號與區塊公式、寫錯的公式紅字原文、工具列插入與預覽與存檔後原文不變、直接打 `$…$` 與點公式改原文、`$100 和 $200` 與程式碼裡的不變；`perf` 沒有公式時不下載 Temml；`export` 保留原文；`translate` 公式不被翻。
