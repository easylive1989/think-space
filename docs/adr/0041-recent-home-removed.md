# 0041. 最近觀看首頁（已移除）

- 狀態：已移除（2026-11-27）
- 日期：2026-11-18
- 相關：設計文件 [2026-11-18-recent-home-design.md](../superpowers/specs/2026-11-18-recent-home-design.md)（[#179](https://github.com/easylive1989/think-space/pull/179)，2026-11-18）

## 背景

曾經以最近觀看當首頁，之後首頁直接是收件匣。

## 決定與做法

**最近觀看（已移除）：**
- 2026-11-18 到 11-26 擁有者的首頁 `/` 是最近觀看（最近打開的白板、文章、書），2026-11-27 依開發者的要求整個拿掉了（「首頁就跳到收件匣」）：`/` 轉到 `/inbox`，`/api/recent` 是 404，伺服器不再記打開了什麼。SQLite 的 `recent_views` 表（schema v42）留著不動、沒有人讀寫（migration 只能往後加）。設計見 [docs/superpowers/specs/2026-11-18-recent-home-design.md](../superpowers/specs/2026-11-18-recent-home-design.md)。
