# 白板 AI 在背景跑：實作計畫

設計：[2026-11-07-ai-canvas-background-design.md](../specs/2026-11-07-ai-canvas-background-design.md)

1. shared：`AiJob`、`AssistantStart`、`AiPlaced`；`AssistantFailure` 加 `interrupted`。
2. 伺服器（先寫失敗的測試）：
   1. schema v28 `ai_jobs`。
   2. `domain/ai-job.ts`：`turnsOf`、`needsPlacing`、搶放規則（`CLAIM_MS`）、`KEEP_PER_SPACE`。
   3. `infrastructure/sqlite/ai-job-repository.ts`。
   4. `application/ai-job-service.ts`：start（背景跑 `AssistantService.ask`）、記憶體裡的話、stop、claim、placed、undone、clear、重新啟動變失敗、只存用到的圖（注入 `AiImages`）。
   5. `http/assistant-routes.ts` 換成新的 API。
3. 網頁：
   1. `api/client.ts` 新的呼叫，拿掉 NDJSON。
   2. `canvas/ai/place-job.ts`：從 `AiPanel` 搬出放上的程式。
   3. `canvas/ai/ai-jobs.ts`：畫布層的狀態（讀、輪詢、搶、放、提示）。
   4. `AiPanel` 改讀伺服器的對話；`conversation.ts` 拿掉。
4. e2e：`ai-canvas` 加 12 個情境、`privacy`、`ai-providers` 改新的 API。
5. CLAUDE.md、全部測試、獨立 review、PR。
