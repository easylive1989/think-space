# 每日回顧

2026-12-11，Paul 的要求：「我希望有一個每天快速 review 我每天的看過的東西」。三個方案（網站裡的「今天」頁、加 AI 摘要、每天送一份回顧進收件匣）裡 Paul 選了**每天送進收件匣**；demo 與 e2e 案例 Paul 同意。

## 做什麼

- 每天台北早上 5:00 起，伺服器把**前一天**（台北 00:00–24:00）寫成一篇文章放進收件匣，來源是「每日回顧」，標題「12/10（四）的回顧」。那天什麼都沒有就不產生。
- 內容（`server/src/domain/daily-review.ts` 的 `reviewMarkdown`）：
  - 開頭一行「讀了 4 篇文章、1 本書，開了 2 個白板，畫了 5 條線，寫了 1 篇筆記。」
  - 讀過的文章：文件的用提及 `[[id|標題]] · 文件 › 資料夾`（從收件匣放到文件的加 `{{green|已放到文件}}`）；還在收件匣的用連結 `[標題](/inbox/read/<id>)`（收件匣的文章不能被提及），寫 `{{orange|還在收件匣，還剩 N 天}}` 或 `{{gray|已略過}}`。狀態是產生那一刻的（文章是快照）。
  - 書：`[[電子書 id|書名]] · 讀到 42%（這天從 31% 開始）`。
  - 白板（五種）：`[[id|名稱]] · 心智圖`。
  - 畫線：那天新增的，引言加 `— [[畫線 id|出處]]`，最多 50 條，其他寫「…還有 N 條」。
  - 寫過的筆記：那天新增或改過的文件文章（沒有來源網址、markdown），「新增」或「修改」；從收件匣放到文件的要放到之後改過才算（`articles.kept_version`）。
- 放到文件後，回顧就是一篇一般的筆記：它提到的文章、書、白板、畫線的「被提到」會列出它，匯出照一般文章。
- 回顧文章自己打開不算（`daily_reviews` 記得每天的回顧是哪篇）。

## 記下打開了什麼

- 網頁的 `shell/seen.ts` 的 `useSeen`：擁有者打開文件文章（`/read/<id>`）、收件匣裡讀（`/inbox/read/<id>`）、電子書（`/books/<id>`）、白板（`/s/<id>`，五種）時，停 1.5 秒（`SEEN_AFTER_MS`，馬上離開的不算、不和開頁時的存檔搶）後 `POST /api/views`（`{ kind: "article" | "book" | "space", id }`，204；不存在 404）。訪客、文章裡嵌入的白板（`ViewOnly`）、試用版不送。旁邊的面板裡打開的不算。
- 伺服器存在 `day_views`（schema v60：`day`、`kind`、`subject`、第一次的 `at`、那時候在不在收件匣 `in_inbox`、書那時讀到哪 `book_from`），一天一個東西一列。產生回顧時刪掉 60 天前的（`VIEWS_KEPT_DAYS`）。`recent_views`（v42）照舊不動。

## 產生

- `application/daily-review-service.ts`：`record`、`make(day)`（只做一次：`daily_reviews` 有那天就回 `{ articleId, made: false }`；沒有內容記 `article_id NULL`）、`makeDue`（`reviewDue`：台北 5:00 之後、昨天還沒做過）。放進收件匣用 `ReadingService.sendToInbox`，`key` 是 `daily-review:<day>`。
- `boot.ts` 每 10 分鐘對每個帳號跑 `makeDue`，所以伺服器 5:00 沒開著（部署）時開起來後補上；只補昨天。
- `POST /api/daily-review`（`{ day }` → `{ articleId, made }`）馬上做那天的：給 e2e 用，網站上沒有入口。
- `/api/views`、`/api/daily-review` 只有擁有者，訪客同一個 401，只讀 token 403；試用版沒有（404）。
- 隱私權政策「你放進網站的內容」多一條說明。

## 測試

- 單元：`server/test/domain/daily-review.test.ts`（台北的一天、5:00、標題、內容）、`server/test/http-daily-review.test.ts`（API、隱私、一次、空的一天、台北 23:59 與 00:01、伺服器沒開著時補上、回顧自己不算）。
- e2e：`npm run e2e -w web -- daily-review`（記下、內容、收件匣的狀態、連結打開對的地方、手機、放到文件後的被提到、匯出），隱私在 `privacy`，試用版在 `trial`。

## 之後：開關與時間（2026-12-12）

設定頁可以關掉每日回顧、選產生的時間（整點，台灣時間）；中午以前產生前一天的，中午以後產生當天的。見 [ADR 0072](../../adr/0072-daily-review-settings.md)。
