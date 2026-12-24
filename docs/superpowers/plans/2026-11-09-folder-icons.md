# 資料夾 icon：實作計畫

設計：[2026-11-09-folder-icons-design.md](../specs/2026-11-09-folder-icons-design.md)。每一步先寫會失敗的測試。

1. shared：`FOLDER_ICONS`、`FolderRecord.icon`。
2. domain：`iconFolder`；SQLite schema v35 `folders.icon`、repository。
3. HTTP：`PATCH /api/folders/<id>` 的 `icon`。
4. Notion：`Icon` 屬性、`SCHEMA_VERSION` 19、重建時還原。
5. web：15 個線條 icon、`FolderLookDialog`（取代 `FolderColorDialog`）、目錄樹畫 icon。
6. e2e：`reader`、`privacy`；文件。
