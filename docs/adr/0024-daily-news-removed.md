# 0024. 每日新聞看板（已移除）

- 狀態：已移除（2026-11-18）
- 日期：2026-11-06
- 相關：設計文件 [2026-11-06-daily-news-design.md](../superpowers/specs/2026-11-06-daily-news-design.md)（[`1018a0bf`](https://github.com/easylive1989/think-space/commit/1018a0bf)，2026-11-06）

## 背景

曾經有每日新聞看板，後來改成用 HTML 文章放進收件匣，再之後連產生新聞的 skill 也拿掉。

## 決定與做法

**每日新聞看板（已移除）：**
- 2026-11-06 到 11-17 的 `/news`（導覽列的「新聞」、`/api/news*`、`think news …`、MCP 的 `read_news`）2026-11-18 依開發者的要求整個拿掉了：當時改成用 `skills/think-space-news` 的腳本產生 HTML 文章放進收件匣（2026-12-11 `skills/think-space-news` 與本機排程也一併移除）。Think Space 不知道哪篇是新聞，沒有任何專為新聞的介面。SQLite 的 `news_items`（schema v27）留著不動、沒有人讀寫；當時的新聞沒有轉檔（開發者同意）。台北日期的工具搬到 `shared/src/days.ts`（`taipeiDayOf`、`isDay`、`shiftDay`）。
