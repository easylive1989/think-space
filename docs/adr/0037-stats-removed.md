# 0037. 統計頁（已移除）

- 狀態：已移除（2026-11-18）
- 日期：2026-11-15
- 相關：設計文件 [2026-11-15-stats-home-design.md](../superpowers/specs/2026-11-15-stats-home-design.md)（[`f99aee24`](https://github.com/easylive1989/think-space/commit/f99aee24)，2026-11-15）

## 背景

曾經有統計首頁，後來拿掉。

## 決定與做法

**統計（已移除）：**
- 2026-11-15 到 11-18 的統計頁（`/stats`、`GET /api/stats`、活動紀錄）2026-11-18 依開發者的要求整個拿掉了：ribbon 與手機 header 沒有「統計」，`/stats` 是找不到的頁面，`/api/stats` 是 404，伺服器不再記活動。SQLite 的 `activity` 表（schema v39）與 `meta` 的 `activity.since` 留著不動、沒有人讀寫（migration 只能往後加）。
