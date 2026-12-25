# 0102. 拿掉每天產生的回顧，和 AI 一起回顧直接看那天的紀錄

- 狀態：採用（那天有沒有內容改成只算真的看過的，見 [0103](0103-review-only-read.md)）
- 日期：2026-12-25
- 相關：拿掉 [0071](0071-daily-review.md)、[0072](0072-daily-review-settings.md)、[0079](0079-daily-review-inbox-read.md)；部分取代 [0097](0097-review-chat.md)

## 背景

「每天產生回顧拿掉吧」。每天早上自動放進收件匣的回顧不要了；「和 AI 一起回顧」留著。但它原本靠每日回顧（`daily_reviews`）才知道要問哪一天，開關與時間也共用同一份設定，所以要一起改。開發者看過設定頁的 demo 後選了只拿掉每天產生的回顧。

## 決定與做法

- 伺服器不再產生回顧：拿掉 `makeDue` 的排程、`POST /api/daily-review`、寫成 markdown 的程式，以及收件匣來源把「每日回顧」排最前面。已經在收件匣或文件的回顧不刪，和其他文章一樣處理。
- 打開過什麼照舊記在 `day_views`（`POST /api/views`、`useSeen`），給「和 AI 一起回顧」用。一天一律是台北的 0 點到 24 點；產生的時間拿掉了，不再有晚上的時間把一天往前移。
- 問哪一天（`domain/review-chat.ts` 的 `inviteDays`）：早上 5 點起問前一天；前一天什麼都沒有就問再前一天。同一天最多問兩天，和以前一樣。回顧過或按過「今天不用」就不問，也不往前找更舊的。
- 能不能開始回顧（`canReview`）：那天已經結束而且有內容，或那天的對話已經開始過（紀錄 60 天後刪掉，舊對話照樣能接著聊）。
- 設定 › 閱讀只剩「打開網站時問我要不要回顧」一個開關。`GET`／`PUT /api/settings/review` 只有 `{ invite }`；關掉時也不記錄打開過的東西。以前存的 `{ enabled, hour, invite }`：`enabled` 或 `invite` 有一個是關的就算關，原本關掉的人不會變成開始記錄。
- 60 天前的紀錄改由每小時的清理刪掉（`dayViews.forgetOld`），開關關著時也會刪。以前只在產生回顧時才刪。
- `daily_reviews` 表留著，不再寫入；只讀它來認出以前產生的回顧，不把它們算成那天讀過或寫過的東西。沒有新的 migration。
- 檔案改名：`day-activity.ts`、`day-views-service.ts`、`day-activity-store.ts`、`day-views-routes.ts`。隱私權政策的「每日回顧」一條併進「和 AI 一起回顧」。
- 測試：`server/test/domain/day-activity.test.ts`、`review-chat.test.ts`、`server/test/http-day-views.test.ts`、`http-review-chat.test.ts`；e2e `npm run e2e -w web -- review-chat`（`daily-review` 拿掉，記錄打開過的東西併進來），以及 `privacy`、`trial`。
