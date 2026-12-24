# 0042. 統一全站卡片的樣子，拿掉框卡

- 狀態：採用
- 日期：2026-11-18
- 相關：設計文件 [2026-11-18-unified-cards-design.md](../superpowers/specs/2026-11-18-unified-cards-design.md)（[#183](https://github.com/easylive1989/think-space/pull/183)，2026-11-18）

## 背景

白板上與白板外的卡片樣子不一致；矩形、圓形框卡與 Excalidraw 原生圖形重疊。

## 決定與做法

- 卡片的樣子（2026-11-18，開發者的要求，統一全站卡片的 Task 1）：白板上的便利貼、畫線卡、嵌入、白板卡同一個圓角、陰影、內距、沒有框線（`styles.css` 的 `--card-radius`、`--card-shadow`、`--card-pad`）；畫線卡沒有左邊的色條，底色是同色的便利貼色（`--note-*`）；嵌入與白板卡是圖在上、名稱與灰字說明在下。白板以外的卡片（卡片牆的卡面、白板清單的縮圖卡、書庫的封面、收件匣條目、統計的數字與區塊）用同一個圓角與陰影、沒有框線（Task 3、4）。e2e：`npm run e2e -w web -- card-style`。設計見 [docs/superpowers/specs/2026-11-18-unified-cards-design.md](../superpowers/specs/2026-11-18-unified-cards-design.md)。

- **矩形／圓形框卡與純文字 2026-11-18 拿掉了**（開發者的要求，統一全站卡片的 Task 2；以前是帶 `customData.shape`（`rectangle`、`ellipse`、`text`）與 `customData.fill` 的便利貼）：畫布工具列、AI 生成、CLI（沒有 `--shape`）、connector 的 `add_to_space` 都不能新增。現有的變成便利貼（`shared/src/elements.ts` 的 `plainSticky`：拿掉 `shape`，`fill` 變成元素的 `backgroundColor`、沒有的是白色 `#ffffff`，位置、大小、文字、字級不變，矩形與圓形沒存對齊的寫上置中）：伺服器每次開資料庫轉一次（`db/schema.ts` 的 `turnShapeCardsIntoStickies`，版本 +1、bump `revision`），`CanvasService.save` 收到帶 `shape` 的（舊分頁、舊的 undo）也照樣轉了再存（`domain/canvas.ts` 的 `withoutCardShapes`），畫布讀到也當便利貼。AI 生成的 `add_to_space` 也沒有 `card`。便利貼的底色是五色加白色（設定列最後一個是白色，取代以前的「透明」）。這段轉換是暫時的，記在 `docs/backlog.md`。
