# 0103. 和 AI 一起回顧只看真的看過的內容

- 狀態：採用
- 日期：2026-12-25
- 相關：設計文件 [2026-12-25-review-only-read-design.md](../superpowers/specs/2026-12-25-review-only-read-design.md)；部分取代 [0071](0071-daily-review.md)（怎麼記打開過的東西）與 [0102](0102-daily-review-removed.md)（那天有沒有內容）；接在 [0097](0097-review-chat.md) 之後

## 背景

「AI 回顧有辦法真的分析是我有看過，而不是點過的那些內容才拿來分析嗎」。頁面顯示 1.5 秒就算打開過，分頁在背景也算，所以只是點開的文章也會被拿去回顧。

## 決定與做法

- 看過沒有由伺服器判斷，規則與門檻都在 `domain/reading.ts` 的 `wasRead`：文章要停留到估計閱讀時間的 40%（10 秒到 3 分鐘之間）而且看到 70%；書停留 60 秒而且往後讀了；PDF 文章和書一樣，看到最後也可以；白板停留 30 秒或編輯過。那天畫過線的文章與書直接算。
- 網頁只回報量到的東西（`shell/reading-meter.ts`、`seen.ts`）：分頁在前景而且兩分鐘內有動作，或影音正在播放，才累計時間；每秒量一次看到哪裡，不在捲動時量。`POST /api/views` 多 `seconds`、`reach`、`from`、`length`、`edited`，打開 1.5 秒後送第一次，之後每 30 秒與離開時送新增的部分。沒有逐字稿的影音只看播放了多久（長度的 40%，10 秒到 3 分鐘之間）。
- schema v66：`day_views` 加 `seconds`、`reach`、`reach_from`、`read_at`。同一天分幾次看會加起來；達標時寫 `read_at`，之後不收回（收件匣的文章之後會被刪掉，沒辦法事後再算）。升級前的紀錄（`seconds` 是 NULL）照舊算看過。
- 只點開過的不進 `day_activity`、不算進邀請的數字，AI 也讀不到收件匣裡的那篇；整天只有點開過的就不問。
- 這是推測，不保證真的讀了。門檻不開放設定，不準再調常數。
- 隱私權政策寫明多記了停留時間、看到哪裡與有沒有編輯；照舊 60 天後刪、不匯出，設定關掉就不記。
- 測試：`server/test/domain/reading.test.ts`、`server/test/http-day-views.test.ts`、`web/test/reading-meter.test.ts`；e2e `npm run e2e -w web -- review-read`（用頁面的時鐘快轉），以及 `review-chat`、`privacy`。
