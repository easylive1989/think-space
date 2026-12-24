# 收件匣訂閱分組

2026-11-04，Paul：「我希望收件匣的 rss 可以分 group」（側欄的訂閱是一長串）。討論後的決定：

- 訂閱可以放進自己建的「分組」：一個訂閱最多在一組，分組不巢狀（和首頁的 space group 一樣）。
- 側欄的分組標題只負責收合，不開「這組的條目」。
- 桌機可以把訂閱拖到別的分組。
- 「全部」維持一個清單、不分段。
- 分組同步到 Notion；CLI 先不做（Paul：可要可不要）。

## 資料

- 新表 `feed_groups`（schema v23）：`id`、`name`、`created_at`、`updated_at`、`deleted`。和 `space_groups` 分開（兩邊的 group 意義不同，也不會互相出現）。
- `feeds.group_id`（同一個 migration）。
- domain：`domain/feed-group.ts`（`newFeedGroup`、`renameFeedGroup`），名稱規則和 space group 一樣（1–100 字，`validation.ts` 的 `name`）。
- 刪除分組：分組軟刪除，裡面的訂閱變成未分組（`feeds.group_id` 設 NULL，排進 outbox），收件匣條目不動。
- 改訂閱的分組不改 `updatedAt`（和 space 換 group 一樣），但排進 outbox 讓 Notion 跟上。

## API（只有擁有者，訪客同一個 401）

- `GET /api/feed-groups`：依建立時間。
- `POST /api/feed-groups`（`{ name }`，201）、`PATCH /api/feed-groups/<id>`（`{ name }`）、`DELETE /api/feed-groups/<id>`（204；不存在 404）。
- `PATCH /api/feeds/<id>`：除了 `title`，也收 `groupId`（字串或 `null`），兩個都可省略、至少一個；分組不存在回 400 `invalid_body`（和 space 一樣）。
- `FeedRecord` 加 `groupId?`，`GET /api/feeds` 帶。

## Notion

- 新資料庫「Think Feed Groups」（`Name`、`Group ID`、`Created`、`Updated`），`SCHEMA_VERSION` 13；「Think Feeds」加 `Group ID`。
- outbox 的 entity type 加 `feedGroup`。
- 全部重建的順序：groups → feed groups → folders → feeds → …；Notion 裡已經刪掉（或沒推上去）的分組，訂閱還原成未分組。

## 畫面

- 側欄（桌機）：「全部」之後是各分組（依名稱），每組一個可收合的標題（▸／▾、名稱、這組的未讀總數），底下是這組的訂閱（依名稱）；最後是「未分組」。沒有任何分組時和現在一樣是一串。收合狀態存在這台裝置的 localStorage（`think.inbox.collapsed`）。
- 分組空著時還是顯示標題，可以把訂閱拖進去。
- 拖曳：桌機把訂閱拖到別的分組標題或分組範圍上放開就換組（有分組時才能拖），失敗顯示錯誤並重新載入。
- 手機：上方的訂閱是一排可以左右滑的 chip，不顯示分組標題，順序照分組排。
- 「管理訂閱」對話框：
  - 「分組」區：新增分組、每組改名與刪除（`confirm`：「刪除分組「X」？裡面的訂閱會變成未分組。」）。
  - 每個訂閱多一個「分組」下拉選單（未分組／各分組），手機和鍵盤用這個換組。

## 測試

- server 單元測試：domain、repository、service（刪除分組讓訂閱未分組）、HTTP（訪客 401、驗證）、Notion mapping、sync-worker、rebuild。
- web 單元測試：側欄分段（`inbox-sections.ts`）。
- e2e：`privacy` 的 owner-only 清單加 `/api/feed-groups`；收件匣情境加建分組、換組、收合。
