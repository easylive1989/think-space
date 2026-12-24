# 資料夾 icon

2026-11-09，Paul 的要求，接在[資料夾顏色](2026-11-09-folder-colors-design.md)之後。

## 需求（Paul 確認過）

- 一組固定的線條 icon（和目錄樹其他 icon 一樣的畫法，不用 emoji）：資料夾（預設）、書、筆記、程式碼、燈泡、星星、旗子、標籤、地球、音樂、影片、圖片、工作、學習、愛心、封存。
- 換了 icon 一樣套用資料夾的顏色（只有預設的資料夾 icon 有淡淡的底色，其他只上框線）。
- 入口：資料夾 ⋯ 的「顏色…」改成「外觀…」，同一個對話框上面選顏色、下面選 icon，選了就套用。
- 子資料夾不繼承；只有擁有者能改（`/api/folders*` 對訪客同一個 401）。

## 資料

- `shared/src/model.ts`：`FOLDER_ICONS`（不含預設的 `folder`），`FolderRecord.icon?`（沒有就是資料夾）。
- SQLite：`folders.icon`（schema v35，`NULL` 是預設）。
- `PATCH /api/folders/<id>` 帶 `icon`（`FOLDER_ICONS` 之一，`null` 拿掉；其他值 400），和顏色一樣不檢查版本、改 `updatedAt`。
- domain：`domain/folder.ts` 的 `iconFolder`。
- Notion：「Think Folders」的 `Icon`（rich_text，空的是預設、不認得的值當預設），`SCHEMA_VERSION` 19。

## 畫面

- `reader/icons.tsx` 加 15 個 icon，`folderIconOf` 依名稱挑。
- `reader/FolderLookDialog.tsx`（取代 `FolderColorDialog.tsx`）：「外觀」對話框，顏色與 icon 各一組 radiogroup（方向鍵移動），選了就套用並關掉。

## e2e（`reader`；隱私在 `privacy`）

1. 資料夾 ⋯ →「外觀…」選「書」，icon 換成書；重新整理後還是書。
2. 選回「資料夾」，恢復預設 icon。
3. 設成藍色的書，icon 是藍色的書。
4. 母資料夾換 icon，子資料夾仍是預設 icon。
5. 手機的目錄樹看得到換過的 icon，也能從 ⋯ 設定。
6. 訪客改資料夾 icon 拿到和其他資料夾 API 同一個 401。
