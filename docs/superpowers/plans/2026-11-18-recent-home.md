# 首頁換成最近觀看：實作計畫

設計見 [../specs/2026-11-18-recent-home-design.md](../specs/2026-11-18-recent-home-design.md)。

1. shared：`RecentItem` 型別（`shared/src/recent.ts`）。
2. server（TDD）：schema v42 `recent_views`；`application/recent-service.ts`（`viewed`、`list`，失敗只寫 log）；`infrastructure/sqlite/recent.ts`（upsert、留 200 列、讀 50 個沒刪的、電子書記成它的書）；`GET /api/recent`；在白板、文章、電子書、書的 GET 記錄（只有 session）。
3. web（TDD）：`recent/recent-view.ts` 的分段與連結；`recent/RecentPage.tsx`；`/` 換成它、`/stats` 是 `StatsPage`；ribbon 的「統計」、手機首頁 header 的「統計」連結；`areas.ts` 認得 `/stats`。
4. e2e：`recent`（新）、`stats`、`privacy`、`perf`。
5. 文件：CLAUDE.md 的「統計」改成在 `/stats`、加「最近觀看」。
