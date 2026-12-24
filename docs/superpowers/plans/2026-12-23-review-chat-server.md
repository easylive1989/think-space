# 和 AI 一起回顧：Task 1 伺服器的實作計畫

設計見 [2026-12-23-review-chat-design.md](../specs/2026-12-23-review-chat-design.md)。這個 Task 不改畫面。

1. **domain**（`server/src/domain/review-chat.ts`，先寫 `server/test/domain/review-chat.test.ts`）：
   - `REVIEW_INVITE_MS`（48 小時）、`REVIEW_FOLDER`（「回顧」）、`ReviewChat`（`state`、`planned`、`noteId`、`noteVersion`）。
   - `inviteDay(latest, chat, settings, now)`：最新一份有內容的每日回顧，48 小時內、開著邀請、還沒 `done`／`dismissed` 才回那天。
   - `reviewChatName(day)`：「12/22 的回顧」；`activityCounts(activity)`；`knownMentions(markdown, ok)`：不認得的提及換成字。
2. **schema v65**：`review_chats`（`day` PK、`state`、`planned`、`note_id`、`note_version`、`at`）。
3. **store**（`infrastructure/sqlite/daily-review-store.ts` 加 `createSqliteReviewChatStore`）：`latestReview`、`chat`、`put`。設定多 `invite`（沒存過是 true）。
4. **`application/review-chat-service.ts`**：`invite()`、`dismiss(day)`。
5. **`application/agent-tools/review-agent.ts`**：scope `review`、`scopeId` 是那天；`check`（那天有內容的每日回顧，否則 `review_not_found`）；`prepare` 記 `started`；工具 `day_activity`、`plan_review`、`save_review_note`，加上問 AI 的只讀工具。
6. **shared**：`AgentScope` 加 `review`；`ReviewInvite` 型別。
7. **http**：`GET /api/review/invite`、`POST /api/review/invite/dismiss`、`/api/review/<day>/ai…`（`agentRoutes`），設定的 `invite`；`allThreads` 的名稱。先寫 `server/test/http-review-chat.test.ts`：隱私（訪客 401、只讀 token 403）、邀請的條件、開始、工具、筆記建立與不覆蓋改過的。
8. `npm test`、typecheck、e2e `daily-review privacy trial ask`。
