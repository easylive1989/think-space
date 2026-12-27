# 0115. 換頁的動作：原生 View Transitions，外殼不動

- 狀態：採用
- 日期：2026-12-27
- 相關：[設計文件](../superpowers/specs/2026-12-27-transitions-design.md)、[0113](0113-pages-keep-what-they-had.md)、[0114](0114-back-to-where-it-was.md)

## 背景

換頁不再變空白以後，仍是瞬間換掉，看不出是去了旁邊、進了一層，還是回來。

## 決定與做法

- **用瀏覽器原生的 `document.startViewTransition`，不加套件。** 不支援的瀏覽器、`prefers-reduced-motion: reduce`、看不到的分頁，直接換頁（設計文件原本說減少動態時留 90ms 淡入淡出，改成完全不動：同步換頁，e2e 也因此穩定）。
- **一個地方決定動作**：`web/src/shell/transition.ts` 的 `motionOf(from, to)` 回傳 `area`（旁邊）、`into`（進去）、`back`（回來）、`none`。文件 A → B、只改查詢字串、`replace` 都是 `none`。
- **網站自己的 location hook**（`shell/site-location.ts`）取代 wouter 的：上一頁、下一頁時網址先變，畫面隔一格才跟著換。
  - 換頁前先等程式碼與沒讀過的清單（`shell/prepare.ts`），最多 300 毫秒；轉場裡只有同步更新，畫面不會凍住。
  - 連點幾個連結只去最後一個。滑動返回的手機瀏覽器已經自己做了動畫時（`hasUAVisualTransition`）不再加。
- **功能列、分頁列、問 AI 按鈕、側欄各有自己的圖層**（`styles.css`，只在 `<html data-motion>` 期間取名）：功能列不動，側欄滑入滑出，其餘淡入淡出。收合側欄、登出用同一套（`change()`）。
- **使用者比動畫快**：圖層不擋點擊，按下滑鼠或按鍵就直接到終點。
- **選中的底色與底線滑過去**（`ui/sliding-mark.ts`）：畫在選中項目的 `::before`／`::after`，用 Web Animations API 從舊位置移過來；最終位置一開始就對。右欄分頁這類「幾選一」用同一個元件 `ui/Segmented.tsx`。
- 分頁標題由 `ui/title.ts` 管：離開文章後還給底下的頁面，不再停在「Think Space」。
- 站內的隱私權與授權條款改用站內連結，不再整頁重新載入。
- 測試：`transition.test.ts`、`title.test.tsx`、`places.test.tsx`；e2e `motion` 開著動畫逐格檢查，其他情境的瀏覽器都設成減少動態效果。
