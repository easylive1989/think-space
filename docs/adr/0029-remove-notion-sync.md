# 0029. SQLite 是唯一的真實來源，拿掉 Notion 同步

- 狀態：採用
- 日期：2026-11-09
- 相關：設計文件 [2026-11-09-remove-notion-sync-design.md](../superpowers/specs/2026-11-09-remove-notion-sync-design.md)（[#134](https://github.com/easylive1989/think-space/pull/134)，2026-11-09）

## 背景

原本 SQLite 的資料會同步到 Notion，比對過資料都在 SQLite 之後拿掉。

## 決定與做法

**資料流：**
- VPS 上的 SQLite 是唯一的真實來源（也是搜尋索引）。R2 是唯一的備份（見上方「部署」）：`think.db` 不存在時從 R2 還原，圖片、書檔、影片不見時從 R2 補；R2 也還原不到的全新伺服器就是空的。
- Notion 同步 2026-11-09 拿掉了（開發者的要求，拿掉前比對過 Notion 上的資料都在 SQLite）：沒有 outbox、背景推送、從 Notion 重建與重建中的唯讀，`/api/sync/*` 是 404。SQLite 的 `outbox`、`notion_pages`、`notion_attached_files` 表與 `meta` 裡 Notion 的資料庫 id 留著不動、沒有人讀寫（migration 只能往後加）；Notion 上的資料留著，是那天的快照。設計見 [docs/superpowers/specs/2026-11-09-remove-notion-sync-design.md](../superpowers/specs/2026-11-09-remove-notion-sync-design.md)。
