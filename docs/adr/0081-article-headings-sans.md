# 0081. 文章的標題與小標題用和內文同一套黑體

- 狀態：採用
- 日期：2026-12-15
- 相關：[0021](0021-design-tokens.md)（design token）、[設計文件：視覺改版](../superpowers/specs/2026-10-27-visual-redesign-design.md)（標題用 `--font-serif`）、這次的 PR

## 背景

「手機文章的字體與電腦文章的字體是不是不一樣？」網站只用系統字型（中文的網路字型太大，會拖慢第一次畫面），`--font-serif` 是 `"Noto Serif TC", "Source Han Serif TC", "Songti TC", "PMingLiU", serif`。Mac 內建宋體，所以電腦上文章標題是襯線字；iPhone 沒有這幾個字型，退回通用的 `serif`，而網頁語言是 `zh-Hant`，iOS 給的是蘋方，標題就變成黑體，連英文也是。同一篇文章在兩台裝置上長得不一樣。

我們比較了兩種統一的方法：自帶襯線字型檔（繁中一個字重好幾 MB，子集又涵蓋不了自己打的內容，違反效能優先），或標題改成和內文同一套黑體。開發者選了後者，而且只改文章頁。

## 決定與做法

- `.article-title`、`.article-title-input`、`.article-body h1`–`h4` 不再設 `font-family`，跟著頁面用 `--font-sans`。
- 白板卡片的標題、書名、畫線引文、問 AI 出處卡的引文仍用 `--font-serif`：電腦上是宋體，手機上照舊退回黑體。
- `web/test/design-tokens.test.ts` 的襯線字清單拿掉文章的這幾個；e2e `reader` 檢查文章標題、小標題與編輯中的標題輸入框和內文是同一種字體。
