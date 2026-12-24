# 視覺重新設計實作計畫

設計：[2026-10-27-visual-redesign-design.md](../specs/2026-10-27-visual-redesign-design.md)

純樣式改動為主，TDD 只用在有邏輯的地方（書封顏色）。每個 task 完成後跑 `npm test -w web` 與 typecheck，最後跑完整 e2e。

## Task 1：共用變數與元件
- `web/src/styles.css`：新變數、字型堆疊、按鈕（`.primary`、`.danger`）、輸入框、focus-visible。
- `web/index.html`：`theme-color` 維持 `#2563eb`。

## Task 2：書架首頁
- 測試先行：`web/test/book-cover.test.ts`，`coverFor(id)` 對同一個 id 永遠回同一組顏色，且結果來自固定色盤。
- `web/src/pages/book-cover.ts`：`coverFor(id)`。
- `SpacesPage.tsx`：頁首、書封格狀；保留 `listitem`、連結名稱與按鈕文字。
- `web/src/pages/SiteHeader.tsx`：首頁與搜尋頁共用的頁首。

## Task 3：畫布外框
- `styles.css`：`.canvas-title`、`.canvas-actions`、`.canvas-selection`、`.relations-panel`、`.mention-menu`、`.canvas-stale`、`.canvas-notice`。
- Excalidraw 主色：在 `.canvas-page .excalidraw` 覆寫 `--color-primary*`、`--color-surface-primary-container`。

## Task 4：卡片
- `.card` 的標題、提及、表格、引用。

## Task 5：搜尋、登入、找不到頁
- `SearchPage.tsx` 用共用頁首；`.hit` 改成卡片列表。
- `LoginPage.tsx`、`NotFoundPage.tsx` 套新樣式。

## Task 6：驗證
- `npm test`、typecheck、`npm run e2e -w web`（含 perf、privacy）。
- 桌面與手機截圖。
