# 0097. 和 AI 一起回顧：打開網站時問要不要回顧，一次一題

- 狀態：部分取代（問哪一天、設定與紀錄見 [0102](0102-daily-review-removed.md)；筆記的標題見 [0144](0144-review-note-title.md)）
- 日期：2026-12-23
- 相關：設計文件 [2026-12-23-review-chat-design.md](../superpowers/specs/2026-12-23-review-chat-design.md)、計畫 [2026-12-23-review-chat-server.md](../superpowers/plans/2026-12-23-review-chat-server.md)（[#405](https://github.com/easylive1989/think-space/pull/405)）；接在 [0071](0071-daily-review.md)、[0072](0072-daily-review-settings.md) 的每日回顧之後；對話沿用 [0085](0085-one-ai-entry.md) 的問 AI 彈窗

## 背景

開發者想「強化 Agent 幫我主動回顧的部分」：「一打開頁面，Agent 發現還沒回顧過，就會問你要不要回顧，然後才進入互動式回顧」。每日回顧本來只列出那天打開過什麼，沒有 AI。AI key 只在瀏覽器（[0026](0026-ai-providers.md)），所以伺服器不能自己在背景跑 AI。開發者看過 demo（邀請泡泡、一次一題的對話、收尾的回顧筆記）後同意這個做法。

## 決定與做法

- **邀請不花 AI 的錢**：`GET /api/review/invite` 只讀伺服器的資料，回傳最新一份有內容的每日回顧（48 小時內、還沒回顧完、沒按過「今天不用」）的那天和數字。網頁只在打開網站時讀一次（`shell/ReviewInvite.tsx`，掛在 `AskLauncher` 裡）；這台裝置沒有「AI 生成」那家的 key 就不問（有那天要問時才載入 vault）。泡泡在貓頭鷹上方，有「開始回顧」「晚點」「今天不用」。「晚點」和 × 只是先收起來，重新打開網站再問；「今天不用」（`POST /api/review/invite/dismiss`）記在伺服器，所有裝置都不再問那天。
- **對話是一個 AI 對話串**：新的 scope `review`，`scopeId` 是那天，路由 `/api/review/<day>/ai…`（沿用 `agentRoutes`），一天一串（沒帶 `threadId` 就接在已有的那串，兩個分頁一起開始也是同一串）；`/api/ai/threads` 把它列成「12/22 的回顧」。按「開始回顧」打開問 AI 的彈窗並切到那天的串；還沒有串就送出第一則「開始回顧」（瀏覽器帶 key）。
- **回顧的 Agent**（`application/agent-tools/review-agent.ts`）：用問 AI 的只讀工具讀整個網站（收件匣只有那天打開過的文章讀得到），加上 `day_activity`（那天的 `DayActivity`）、`plan_review`（3 到 5 題，畫面顯示「第 n 題 · 大約還有 m 題」）、`save_review_note`。system prompt 要它先講兩三個主題，然後一次只問一題，用 search 找以前相關的筆記來問想法有沒有變，最後用使用者的話寫筆記。
- **只寫一樣東西**：`save_review_note` 在文件的「回顧」資料夾（沒有就建）建立**新的**筆記。同一天再存一次（一天一篇），只有在 AI 寫了之後沒人改過時才換成新的內容；擁有者改過就不寫，除非帶 `new: true` 另存一篇。不認得的提及寫成字。這篇筆記在擁有者改過之前不算進每日回顧的活動，回顧自己不會讓隔天又有一份。其他既有的內容一律不改。
- 資料：schema v65 `review_chats`（`day`、`state` `started`／`done`／`dismissed`、`planned`、`note_id`、`note_version`），不放進匯出；每日回顧的設定多了 `invite`（設定 › 閱讀「打開網站時問我要不要回顧」，沒存過是開著；每日回顧關掉時它也跟著停用）。
- 彈窗在回顧的串：標題是那天，加上「回顧」標籤與進度；輸入框上方有「跳過這題」「換下一個主題」「好了，幫我整理」三個快速回覆；存好的筆記在那則訊息下面（「打開筆記」會收掉彈窗、「接著聊」）；AI 提到的文章與書直接寫出名稱（按了照樣打開來源），不像問 AI 換成出處編號；不顯示搜尋網路、範圍與「存成筆記」。
- 隱私：所有 API 只有擁有者能用，訪客一律同一個 401；只讀 token 不能 dismiss、不能開始（403）；試用版沒有這個功能（404）。隱私權政策加一條 `privacy.reviewChat`。
- 測試：`server/test/domain/review-chat.test.ts`、`server/test/http-review-chat.test.ts`、`web/test/ask-review.test.ts`；e2e `npm run e2e -w web -- review-chat`，以及 `privacy`、`trial`。假 AI（`web/e2e/fake-agent.ts` 的 `reviewAnswer`）在有回顧工具、訊息沒有腳本時，照著回顧的流程回答。
