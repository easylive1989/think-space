# 0096. 粗體與斜體照 CJK-friendly 的規則辨識

- 狀態：採用
- 日期：2026-12-22
- 相關：[0032 文章編輯器](0032-article-editor.md)、[markdown-cjk-friendly 規格](https://github.com/tats-u/markdown-cjk-friendly/blob/main/specification.md)、[CommonMark issue #650](https://github.com/commonmark/commonmark-spec/issues/650)

## 背景

CommonMark 規定 `**` 前面是標點、後面接著字的時候不能當成結尾，所以中文常寫的 `**拼字錯誤：**當變數`、`這是**「重點」**的意思` 在文章、卡片裡都直接顯示星號。英文的標點後面通常有空白，中文、日文、韓文沒有，這是 CommonMark 已知的問題。

## 決定與做法

- 網頁的兩個 markdown 解析器都加上 [`marked-cjk-friendly`](https://www.npmjs.com/package/marked-cjk-friendly)（規格作者寫的 marked 擴充功能）：`renderMarkdown`（閱讀、卡片）與 TipTap 編輯器（`Markdown.configure({ marked })`）。旁邊是中日韓的字或全形標點時，`*`、`_`、`~` 的兩邊算是字的邊界；英文照 CommonMark 不變（`**foo:**bar` 還是星號）。
- 每個編輯器用自己的 `Marked` 實例：TipTap 預設用 marked 全站共用的那一個，每開一個編輯器就往裡面加一次自己的 tokenizer。
- 標籤與搜尋摘要用的純文字（`shared/src/markdown-text.ts` 的 `markdownAsText`）照同一套規則拿掉記號，和畫面讀到的字一樣（`web/test/markdown-text.test.ts` 比對）。
- 存的 markdown 不變，舊的內容打開就是粗體，不需要 migration。
