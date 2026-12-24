# 資料夾顏色

2026-11-09，Paul 的要求：閱讀區目錄樹的資料夾可以設定顏色，比較好認。

## 需求（Paul 確認過）

- 顏色：無（預設灰）、紅、橘、黃、綠、藍、紫、粉紅。
- 只有資料夾 icon 上色（框線用那個顏色、裡面淡淡的底色），名稱文字維持原本的顏色。
- 入口：資料夾 ⋯ 選單的「顏色…」，打開一排色塊，目前的打勾（`aria-checked`），選「無」恢復預設。選了就套用、關掉。
- 子資料夾不繼承，每個資料夾各自設定。
- 只有擁有者：`/api/folders*` 對訪客本來就是同一個 401。

## 資料

- `shared/src/model.ts`：`FOLDER_COLORS`（`red`、`orange`、`yellow`、`green`、`blue`、`purple`、`pink`），`FolderRecord.color?`（沒有就是無）。
- SQLite：`folders.color`（schema v34，`NULL` 是無）。
- `PATCH /api/folders/<id>` 帶 `color`（`FOLDER_COLORS` 之一，`null` 拿掉；其他值 400）。和搬資料夾一樣不檢查版本（資料夾本來就沒有版本），改 `updatedAt`、排進 outbox。
- domain：`domain/folder.ts` 的 `colorFolder`。
- Notion：「Think Folders」的 `Color`（rich_text，空的是無；讀到不認得的值當無），`SCHEMA_VERSION` 18。從 Notion 重建時還原。

## 畫面

- `reader/FolderTree.tsx`：資料夾 icon 帶 `data-color`，`styles.css` 用 `--folder-<顏色>` token 上色。手機的目錄樹是同一個元件。
- `reader/FolderColorDialog.tsx`：對話框，八個色塊（radiogroup），Escape、點外面關掉。

## 不做

- 「移到資料夾」對話框是原生的 `<select>`，macOS 上的選項不能上色，所以那裡不顯示顏色。

## e2e（`reader`；隱私在 `privacy`）

1. 資料夾 ⋯ →「顏色…」→ 藍色，icon 變藍；重新整理後還是藍色。
2. 再選「無」，icon 恢復預設，重新整理後也是。
3. 母資料夾設成紅色，子資料夾的 icon 仍是預設。
4. 有顏色的資料夾拖到別的資料夾裡，顏色不變。
5. 手機的目錄樹看得到顏色，也能從 ⋯ 設定。
6. 訪客改資料夾顏色拿到和其他資料夾 API 同一個 401。
