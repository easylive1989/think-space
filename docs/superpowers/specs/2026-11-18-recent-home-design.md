# 首頁換成最近觀看，統計搬到 /stats（2026-11-18）

Paul 的要求：「把首頁換成最近觀看吧，讓統計有一個獨立的頁面」。做法是 Paul 2026-11-18 同意的建議。

## 什麼算「看過」

- 打開白板（`/s/<id>`，含閱讀時的白板面板）：`GET /api/spaces/<id>/elements`（不含 `?shared=1`）。
- 打開文章（含筆記、HTML 文章）：`GET /api/articles/<id>`。
- 打開書：電子書閱讀器（`GET /api/books/<id>`，記成連著它的那本書）與書的資訊頁（`GET /api/listed-books/<id>`）。
- 只在擁有者用瀏覽器登入（session cookie）時記；CLI、API token、Claude connector、訪客都不記（和 `article_read` 一樣）。
- 收件匣、卡片牆、搜尋不算。

## 資料

- SQLite `recent_views`（schema v42）：`(kind, subject)` 一列（`kind` 是 `space`、`article`、`book`；書記的是 `listed_books` 的 id），`at` 是最後一次看的時間。再看一次只更新 `at`。
- 每個帳號只留最新 200 列（寫入時刪掉更舊的）。
- **不回填**：從上線那天開始記。
- 記錄失敗只寫 log，不影響原本的讀取。

## API

`GET /api/recent`（只有擁有者，訪客與 token 以外的人同一個 401；`no-store`）：最近看的 50 個，新到舊，已刪除的不列。

```ts
type RecentItem =
  | { kind: "space"; id; name; coverFileId?; isPublic; at }
  | { kind: "article"; id; title; folderPath; note: boolean; html: boolean; at }
  | { kind: "book"; id; title; author?; coverFileId?; ebookId?; at };
```

書的封面：自己的，沒有就用電子書的；有電子書時點了開閱讀器（`/books/<ebookId>`），沒有開資訊頁（`/books/listed/<id>`），和書庫一樣。

## 畫面

- 擁有者的 `/` 是「最近觀看」（`web/src/recent/RecentPage.tsx`）：分「今天／昨天／這週／更早」（台北的日期，這週是週一起），一列一個：白板是小縮圖（封面或 `boardNotes`），文章是筆記／網頁 icon 加資料夾路徑，書是小封面（沒有就 `coverFor` 色塊），右邊是「N 分鐘前」。
- 沒有紀錄時：「還沒有看過的東西」加上到白板、閱讀的連結。
- 統計整頁搬到 `/stats`，內容不變。桌機 ribbon 最下面加「統計」icon（設定上方）；手機分頁列不加，首頁 header 右邊放「統計」連結。logo 照舊回 `/`。
- 訪客的 `/` 與 `/stats` 都只有 `VisitorLanding`，不打 API。

## 測試

- 單元：domain 的分段（`recent-view.ts`）、HTTP（只有擁有者、只記 session、刪掉的不列、200 列的上限）。
- e2e：`recent`（新）、`stats`（改成 `/stats`、ribbon 與手機連結）、`privacy`（`/api/recent` 401、訪客看公開白板與文章不留紀錄、訪客 `/stats`）、`perf`（首頁與 `/stats` 1 秒內）。
