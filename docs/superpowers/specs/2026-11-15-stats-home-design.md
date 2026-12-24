# 首頁改成統計、新聞搬到 /news（2026-11-15）

Paul 的要求：「把新聞頁面做成一個獨立頁面，首頁變成統計分析」。需求在 thread 裡問了兩輪，demo（假資料）看過：首頁沿用網站本來的藍色；新聞頁改成報紙風，圖片照原色。

## 需求（Paul 選的）

- 首頁（擁有者的 `/`）：
  - **(a) 總量**：白板（公開幾個）、卡片（畫線卡幾張）、文章（筆記、未分類幾篇）、畫線（書、文章各幾條）、書（在讀、今年讀完幾本）。
  - **(e) 活動熱度圖**：最近一年（53 週，台北時間），一天一格，顏色深淺是那天做了幾件事；可以篩「全部、白板、閱讀、收件匣、書」。
  - **(b) 產出趨勢**：存網址、筆記、畫線、新卡片，最近 12 週（週一到週日，一週一根）或最近 12 個月（一月一根）。
  - **(c) 收件匣**：最近 30 天進來的條目，存到閱讀、略過、還沒看各幾則，加上存最多的三個訂閱。
  - 右上「今天的新聞（N 則）→」連到 `/news`。
- 活動紀錄**從上線那天開始記**（Paul 選的，不拿以前的資料補）；總量和收件匣 30 天是現有資料，馬上有數字。頁上寫「活動從 X 月 X 日開始記錄」。
- 新聞：`/news` 是今天，`/news/<日期>` 照舊；導覽列（桌機 ribbon、手機分頁列）「卡片」後面加「新聞」；logo 回到 `/`（統計）。
- 手機：一欄，總量兩欄小方塊 → 熱度圖（顯示最近半年，可以橫滑看更早）→ 產出 → 收件匣；整頁不能左右滑。
- 新聞頁報紙風：米白紙色、明體（網站已有的 `--font-serif`，不從外面載字型）、報頭「日報」與中文日期、粗細兩條線、主題變成報頭下的版面列、頭條大標配大圖與兩欄摘要、其他新聞每個主題一版（桌機三欄、欄間細線）、「存到閱讀」「複製連結」改成小字連結。圖片照原色。

## 活動紀錄

SQLite `activity`（schema v39）：`day`（台北的 YYYY-MM-DD）、`kind`、`subject`（那件事的對象 id）、`at`；`PRIMARY KEY (day, kind, subject)`，**同一天同一件事對同一個對象只算一次**（`INSERT OR IGNORE`）。開始記錄的日子寫在 `meta` 的 `activity.since`（migration 時）。只有擁有者讀得到，跟著資料庫備份到 R2。

| kind | 分類 | 什麼時候記 |
|---|---|---|
| `card_new` | 白板 | 畫布存進一張新的便利貼（含框卡、純文字）、嵌入、白板卡；畫線卡放進白板 |
| `card_edit` | 白板 | 已有的那幾種卡文字改了（同一天剛新增的不再算） |
| `article_clip` | 閱讀 | 存網址、剪輯、收件匣或新聞存成新文章（已存過的不算） |
| `note_new` | 閱讀 | 新增筆記（沒有來源網址的文章） |
| `article_edit` | 閱讀 | 改文章的標題或內文（同一天剛存或剛新增的不再算） |
| `article_read` | 閱讀 | 擁有者在網站上打開一篇文章（瀏覽器的 session，CLI 與 connector 讀的不算） |
| `highlight` | 閱讀 | 新的畫線 |
| `inbox_save` | 收件匣 | 收件匣的條目存到閱讀 |
| `inbox_skip` | 收件匣 | 略過（「全部略過」每則各算一次） |
| `book_read` | 書 | 擁有者在網站上打開電子書 |

規則在 `domain/activity.ts`（分類、同一天被誰蓋過去），記錄在 use case 裡（`ActivityLog`，寫入成功後記；記不進去只寫 log，不讓原本的動作失敗）；「打開」是 HTTP 層的事（只有 session cookie 才記），在 `reading-routes.ts`、`ebook-routes.ts`。

## API

`GET /api/stats`（只有擁有者，訪客同一個 401，`no-store`）回 `StatsOverview`（`shared/src/stats.ts`）：

- `today`、`since`
- `totals`：`spaces { count, public }`、`cards { count, quotes }`（和卡片牆一樣：共用的算一張，空白便利貼不算，不含白板卡）、`articles { count, notes, uncategorized }`、`highlights { count, books, articles }`、`books { count, reading, finishedThisYear }`（書的資訊；在讀是進度 1–99% 或連的電子書讀到 0–99%）
- `activity`：最近 371 天有活動的日子，`{ day, board, read, inbox, book }`
- `output`：`weeks`、`months` 各 12 個 `{ start, clip, note, highlight, card }`
- `inbox`：`{ incoming, saved, skipped, unread, topFeeds: [{ title, saved }] }`（30 天內進來的，依現在的狀態）
- `newsToday`：今天幾則新聞

查詢在 `infrastructure/sqlite/stats.ts`（跨表的讀取，像卡片牆），use case 是 `application/stats-service.ts`。

## 畫面

- `web/src/stats/StatsPage.tsx`（首頁，跟原本的新聞頁一樣直接載入，不 lazy）；熱度圖的格子與月份標籤在 `stats/heatmap.ts`（純函式，單元測試）。
- `areas.ts`：`isHome` 只有 `/`；新的 area `news`（`/news`、`/news/<日期>`）。
- 新聞頁的樣式全部換成 `.news-*` 的報紙風（`styles.css`），結構與功能不變。

## 測試

- 單元：`domain/activity`、`ActivityLog` 的 SQLite、`StatsService`（總量、趨勢分桶、收件匣）、HTTP（401、記錄打開）、web 的 `heatmap`。
- e2e（Paul 確認過的 8 個）：新的 `stats` 情境（總量、今天那格與篩選、產出、收件匣、手機一欄）、`news`（`/news`、導覽列「新聞」）、`privacy`（訪客 `/`、`/news` 只有 `VisitorLanding`，`/api/stats` 同一個 401）、`perf`（首頁 1 秒內）。
