# 0022. 公開文章（已移除）

- 狀態：已移除（2026-11-27）
- 日期：2026-11-05
- 相關：設計文件 [2026-11-05-public-articles-design.md](../superpowers/specs/2026-11-05-public-articles-design.md)（[`ae344473`](https://github.com/easylive1989/think-space/commit/ae344473)，2026-11-05）

## 背景

曾經讓文章可以公開給訪客看；2026-11-27 改成所有東西都只有擁有者看得到。

## 決定與做法

- 公開文章（2026-11-05 到 11-27，已移除）：2026-11-27 依開發者的要求拿掉了，文章只有擁有者看得到（`articles.is_public` 留著不動、沒有人讀寫；`PATCH` 帶 `isPublic` 是 400）。部落格的日期與摘要留著（2026-11-08，部落格搬家的 Task 3）：`articles.published_on`（YYYY-MM-DD）、`summary`（純文字，最多 1000 字；schema v30），`PATCH` 帶 `publishedOn`、`summary`（`null` 拿掉；不用 `base`、不 bump `version`、不改 `updatedAt`），`think article update --published`／`--summary`，文章工具列 ⋯ 的「發佈日期與摘要…」（`reader/PublicationDialog.tsx`）。部落格的 build 用只讀的 API token 讀（見「隱私」的部落格）。設計見 [docs/superpowers/specs/2026-11-05-public-articles-design.md](../superpowers/specs/2026-11-05-public-articles-design.md)（已移除）。
