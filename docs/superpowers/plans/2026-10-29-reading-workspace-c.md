# 閱讀思考工作區 PR C 實作計畫：RSS 訂閱與收件匣

設計：[2026-10-29-reading-workspace-design.md](../specs/2026-10-29-reading-workspace-design.md)「PR C：RSS 訂閱與收件匣」

每個 task 先寫會失敗的測試、看它失敗、再實作。

## Task 1：解析 feed
- `infrastructure/web/feed-parse.ts`：`parseFeed(xml, url)`（RSS 2.0／1.0、Atom）、`findFeedLinks(html, url)`、`parseOpml(xml)`。
- worker thread 也能跑解析（`extract-thread.mjs` 分任務）。
- 測試：`test/feed-parse.test.ts`。

## Task 2：抓 feed
- `safe-fetch.ts` 拆出通用的 `fetchText`（可指定接受的型別、條件請求、304）。
- `infrastructure/web/feed-reader.ts`：`FeedReader`（application 的介面）實作：抓、遇到 HTML 就找 feed 連結、解析。
- 測試：`test/web-fetch.test.ts`、`test/feed-reader.test.ts`。

## Task 3：資料與領域
- migration v14：`feeds`、`feed_items`。
- `domain/feed.ts`、`FeedRepository`（排 outbox `feed`）、`infrastructure/sqlite/feed-items.ts`（收件匣，不同步）。
- 測試：`test/domain/feed.test.ts`、`test/feed-items.test.ts`。

## Task 4：FeedService
- 訂閱（找 feed、去重）、改名、取消、更新（一個／全部）、收件匣、儲存（用 `ReadingService.importArticle`）、略過、OPML、清掉舊項目。
- 背景排程（boot，每 30 分鐘）。
- 測試：`test/application/feed-service.test.ts`。

## Task 5：HTTP
- `http/feed-routes.ts`，`app.ts` 掛上與 rebuild 唯讀。
- 測試：`test/http-feeds.test.ts`（含訪客同一個 401）。

## Task 6：Notion
- `FEED_SCHEMA`、`feedToProps`／`propsToFeed`、`SCHEMA_VERSION` 7、sync-worker、rebuild 的 `feeds` phase、sync-store。
- 測試：mapping、sync-worker、rebuild、schema。

## Task 7：網頁
- `api` 加 feeds／inbox；`/read/inbox`、`InboxView`、`FeedsDialog`、目錄樹的「收件匣」列。
- 測試：`reader.test.tsx`。

## Task 8：CLI、e2e、文件
- `think feeds`、`think feed …`、`think inbox …`；`cli-reading.test.ts`。
- e2e `reader` 加訂閱→收件匣→儲存→略過；`privacy` 加 feeds／inbox。
- 文件：`CLAUDE.md`、`AGENTS.md`、`docs/cli.md`、`skills/think-space/SKILL.md`、`docs/backlog.md`。
