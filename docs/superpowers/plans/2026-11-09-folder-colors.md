# 資料夾顏色：實作計畫

設計：[2026-11-09-folder-colors-design.md](../specs/2026-11-09-folder-colors-design.md)。每一步先寫會失敗的測試。

1. shared：`FOLDER_COLORS`、`FolderRecord.color`。
2. domain：`colorFolder`（`test/domain/folder.test.ts`）。
3. SQLite：schema v34 `folders.color`、repository 讀寫（`test/db.test.ts`）。
4. HTTP：`PATCH /api/folders/<id>` 的 `color`（`test/http-reading.test.ts`）。
5. Notion：`Color` 屬性兩個方向、`SCHEMA_VERSION` 18、重建時還原（`notion-mapping`、`sync-store`、`notion-schema` 測試）。
6. web：`api.updateFolder` 帶 `color`、`FolderColorDialog`、目錄樹 icon 上色、token。
7. e2e：`reader`（案例 1–5）、`privacy`（案例 6）。
8. 文件：CLAUDE.md。
