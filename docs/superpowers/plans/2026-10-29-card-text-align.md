# 卡片文字對齊：實作計畫

設計見 [../specs/2026-10-29-card-text-align-design.md](../specs/2026-10-29-card-text-align-design.md)。每個 task 先寫會失敗的測試，看它失敗，再實作。

1. **shared 與 element-mapping**（`shared/src/elements.ts`、`web/src/canvas/element-mapping.ts`，測試 `shared/test/elements.test.ts`、`web/test/element-mapping.test.ts`）
   - `cardTextAlign`、`cardVerticalAlign` 驗證；`defaultCardAlign(kind, shape)`。
   - `cardData` 讀出、`toInput` 寫回兩個欄位；無效值丟掉。
2. **卡片排版**（`web/src/cards/CardView.tsx`、`web/src/styles.css`，測試 `web/test/cards.test.tsx`）
   - class、非置頂時的 `.card-text` 包裝、編輯中也套用、memo 比較。
3. **工具列**（`CanvasToolbar.tsx`、`CanvasPage.tsx`，測試 `web/test/canvas-toolbar.test.tsx`）
   - 兩組按鈕、`aria-pressed`、多選混合狀態；等於預設值時拿掉欄位。
4. **e2e**：`canvas` 情境加一段：設成置中＋置底，重新整理後仍在；跑 perf。
5. **文件**：CLAUDE.md 架構重點加一行。
