# 0114. 返回時回到原本的位置

- 狀態：採用
- 日期：2026-12-27
- 相關：[設計文件](../superpowers/specs/2026-12-27-transitions-design.md)、[0113](0113-pages-keep-what-they-had.md)、[0109](0109-inbox-back-to-its-list.md)

## 背景

從文章回收件匣、從白板回清單都回到最上面；看過的白板再打開又縮放成全部。瀏覽器自己的還原在資料讀好之前就做完，所以沒有用。

## 決定與做法

- **捲動位置我們自己記**（`web/src/shell/places.ts`），`history.scrollRestoration` 設成 `manual`。離開一頁時記下視窗、文章（`.reader-main`）、側欄捲到哪裡。
  - 每一筆瀏覽紀錄在 `history.state` 有自己的名字（`place`），上一頁、下一頁照名字還原；站內連結走 `useSiteLocation`，由它加上名字。
  - **返回的連結**（‹ 收件匣、白板的 ←、書的 ← 書庫）帶 `state={BACK}`，回到那個網址上次的位置；書庫與白板用 `backTo()` 回到離開時的網址（分類還在）。其他連結一律從頂端開始。
  - 從白板、書、收件匣的文章按功能列回到它的清單，也算返回（寬螢幕的白板沒有 ←）。
  - 內容還沒那麼長時等它，最多 3 秒；使用者一碰就不再等。
  - 重新整理也回到原位：`sessionStorage` 只存名字與數字，沒有網址與內容。網址的部分只在記憶體，登出就清掉（和 `ui/kept.ts` 一起）。
- **白板的位置與縮放**在網站開著的期間記得（心智圖、循環圖在 `use-viewport.ts`，自由白板在 `CanvasPage.tsx`）。網址有 `?focus` 時以它為準；旁邊面板裡的白板不記。
- 卡片牆再打開時讀到和離開時一樣長，才回得到原位。
- 測試：`web/test/places.test.tsx`；e2e：`places`（桌機與手機）。
