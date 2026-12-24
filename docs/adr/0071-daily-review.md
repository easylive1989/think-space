# 0071. 每日回顧送進收件匣

- 狀態：部分取代（產生的時間與開關見 [0072](0072-daily-review-settings.md)；收件匣讀過的一區見 [0079](0079-daily-review-inbox-read.md)；和 AI 一起回顧見 [0097](0097-review-chat.md)）
- 日期：2026-12-11
- 相關：設計文件 [2026-12-11-daily-review-design.md](../superpowers/specs/2026-12-11-daily-review-design.md)（[#341](https://github.com/easylive1989/think-space/pull/341)，2026-12-11）

## 背景

「每天快速 review 我每天看過的東西」。比較過三種做法（網站裡的「今天」頁、再加上 AI 摘要、每天送一份回顧進收件匣），選了送進收件匣：收件匣本來就是每天要看的地方，不用多一個入口，想留的放到文件就好。

## 決定與做法

- 擁有者打開文件文章、收件匣裡讀、電子書、白板（五種）時，網頁在頁面停 1.5 秒後送 `POST /api/views`（`shell/seen.ts` 的 `useSeen`，馬上離開的不算，也不和開頁時的存檔搶；訪客、嵌入的白板、試用版、旁邊的面板不送），伺服器記在 `day_views`（schema v60，台北的一天一個東西一列，60 天後刪）。
- 每天台北 5:00 起（`boot.ts` 每 10 分鐘 `makeDue`，伺服器沒開著時開起來補，只補昨天）把前一天打開過的文章（收件匣的寫狀態，用 `/inbox/read/<id>` 連結）、書（讀到幾 %）、白板、那天的畫線與寫過的筆記寫成一篇 markdown（`domain/daily-review.ts` 的 `reviewMarkdown`，提及連過去），用 `sendToInbox` 放進收件匣（來源「每日回顧」、`key` `daily-review:<day>`），一天只做一次（`daily_reviews`），那天什麼都沒有就不做；回顧自己打開不算。
- 從收件匣放到文件的文章要之後改過才算筆記（`articles.kept_version`，trigger 寫）。
- `POST /api/daily-review`（`{ day }`）馬上做那天的，給 e2e 用、沒有入口。兩個 API 只有擁有者，訪客同一個 401，只讀 token 403，試用版 404。
- 文章裡站內的連結（`/` 開頭）在站內打開（`ArticleView`）。隱私權政策有寫。
- e2e：`npm run e2e -w web -- daily-review`，也在 `privacy`、`trial`。
