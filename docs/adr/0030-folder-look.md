# 0030. 資料夾的顏色與 icon

- 狀態：採用
- 日期：2026-11-09
- 相關：設計文件 [2026-11-09-folder-colors-design.md](../superpowers/specs/2026-11-09-folder-colors-design.md)（[#132](https://github.com/easylive1989/think-space/pull/132)，2026-11-09）；設計文件 [2026-11-09-folder-icons-design.md](../superpowers/specs/2026-11-09-folder-icons-design.md)（[#133](https://github.com/easylive1989/think-space/pull/133)，2026-11-09）

## 背景

資料夾多了要好認。

## 決定與做法

- 資料夾顏色與 icon（2026-11-09，開發者的要求）：資料夾 ⋯ 的「外觀…」（`reader/FolderLookDialog.tsx`，上面顏色、下面圖示）選無、紅、橘、黃、綠、藍、紫、粉紅（`shared/src/model.ts` 的 `FOLDER_COLORS`），只有目錄樹的資料夾 icon 上色（`styles.css` 的 `--folder-<顏色>` token），名稱不變；子資料夾不繼承。存在 `folders.color`（schema v34，`NULL` 是無），`PATCH /api/folders/<id>` 帶 `color`（`null` 拿掉，其他值 400；資料夾沒有版本，改 `updatedAt`）。icon 是一組線條 icon（`shared/src/model.ts` 的 `FOLDER_ICONS`：書、筆記、程式碼、燈泡、星星、旗子、標籤、地球、音樂、影片、圖片、工作、學習、愛心、封存；不用 emoji，畫法在 `reader/icons.tsx` 的 `FolderLook`），一樣套用顏色（只有預設的資料夾 icon 有底色）、子資料夾不繼承：`folders.icon`（schema v35，`NULL` 是資料夾），`PATCH` 帶 `icon`（`null` 拿掉）。「移到資料夾」對話框是原生 `<select>`，不顯示顏色與 icon。e2e 在 `reader`，隱私在 `privacy`。設計見 [資料夾顏色](../superpowers/specs/2026-11-09-folder-colors-design.md)、[資料夾 icon](../superpowers/specs/2026-11-09-folder-icons-design.md)。
