# 0110. 記錄每則 AI 訊息的模型、用量與耗時

- 狀態：部分取代（用量現在也進 API 與畫面，見 [0112](0112-ask-shows-usage.md)）
- 日期：2026-12-26
- 相關：[0050](0050-ai-agent.md)（AI 生成）、[0060](0060-ask-ai.md)（問 AI）

## 背景

AI 訊息（問 AI、AI 生成、和 AI 一起回顧）只留下問題、回答與工具步驟，看不出花了多少 token、跑了多久，成功的訊息也查不到是哪個模型答的。

## 決定與做法

- 記在 `agent_jobs`（schema v67），不接外部服務，也不多存使用者的內容：`model` 從開始就記（以前只有失敗才記），結束時記 `ended_at`（耗時是它減 `created_at`）、`asks`（問了模型幾次）、`input_tokens`、`cached_tokens`、`output_tokens`。完成、失敗、停止、逾時都記。
- token 是一則訊息裡每次回答的合計，兩家的算法統一：`input_tokens` 是模型讀的全部輸入，`cached_tokens` 是其中從供應商的快取讀的（Claude 分開算，所以加起來；OpenAI 本來就包含）。`output_tokens` 含思考。
- 不知道的是 `NULL`，不是 0：以前的訊息、跑到一半伺服器重新啟動的（只有 `model`）、供應商沒有說用量的。
- 沒算進去的：停止、逾時或失敗的那一次回答（供應商在回答結束時才給完整的用量，但可能照樣收費），所以這些訊息的 token 是下限；生圖與搜尋網路的費用；翻譯、簡介、逐字稿（不是 Agent）。
- 用量與耗時還不進 API 與畫面，直接查資料庫；`model` 本來就在 `AgentJob`，現在每則訊息都帶（只有擁有者看得到，畫面沒有用到）。它跟著訊息走：刪掉對話或被新的擠掉時一起不見，不是長期的統計。
- 測試：`server/test/http-agent-usage.test.ts`、`agent-models.test.ts`、`agent-loop.test.ts`、`db.test.ts`。
