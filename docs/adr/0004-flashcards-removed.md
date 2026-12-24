# 0004. 拿掉閃卡

- 狀態：已移除（2026-10-29）
- 日期：2026-10-29

## 背景

閃卡（FSRS 複習）沒有在用，整個功能拿掉。

## 決定與做法

**閃卡（已移除）：**
- 2026-10-29 整個功能拿掉了（畫面、API、FSRS、Notion 同步）。SQLite 的 `flashcards`、`flashcard_reviews` 表（schema v12）和 Notion 的「Think Flashcards」資料庫都保留不動，沒有人讀寫；migration 只能往後加，不要刪 v12。
