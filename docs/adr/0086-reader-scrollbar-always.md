# 0086. 文章的捲軸一直顯示、被紙的圓角裁切

- 狀態：採用
- 日期：2026-12-17
- 相關：部分取代 [0021](0021-design-tokens.md)（「文章的捲軸是細的、只在捲動時出現」那一條）；PR 見下

## 背景

桌機上文章的紙（文件閱讀頁與收件匣裡讀的那篇）原本的捲軸是細的、只在捲動時出現，而且畫在紙最右邊、上下兩端超出紙的 28px 圓角，像蓋在紙上。開發者要的是 Gmail 那樣（2026-12-17）：粗一點、一直顯示、在紙裡面緊貼右邊框線，被紙的圓角裁切。demo 給開發者確認過。

## 決定與做法

- **紙和捲動的元素分開**：`.reader-main` 外面包一層 `.reader-paper`（`ReaderPage`、`InboxArticle`），圓角、灰邊、陰影從 `.reader-main` 搬到 `.reader-paper`，它 `overflow: hidden`，文章照舊在 `.reader-main` 裡捲動。捲動元素自己的圓角不會裁到自己的捲軸，外層的會；不用 `clip-path`，因為它會裁掉陰影和紙裡面 `position: fixed` 的東西（`.modal-backdrop` 的對話框、畫線選單）。
- **有 ribbon 的寬螢幕（有紙的時候）**：`::-webkit-scrollbar` 寬 12px，槽是紙的一部分（不蓋字），拇指 `--gray-400`、靠右的一側是直的，滑過 `--gray-500`、按住 `--gray-600`，`prefers-contrast: more` 用 `--fg`；這裡把 `scrollbar-width`、`scrollbar-color` 設回 `auto`，否則 Chrome 121 之後不理 `::-webkit-scrollbar`。不支援 `::-webkit-scrollbar` 的瀏覽器（Firefox）用自己的捲軸，一直顯示、同樣的灰。
- **手機與窄視窗（沒有紙）**照舊：細的、捲動時才出現（`ui/scroll-hint.ts`）。
- e2e：`reader` 檢查紙 `overflow: hidden`、捲軸佔 12px 且貼齊紙的右邊；headless Chrome 預設把所有捲軸藏起來，所以 harness 的 `newPage({ scrollBars: true })` 另開一個不藏捲軸的瀏覽器。
