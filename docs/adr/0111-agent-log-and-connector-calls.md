# 0111. 錯誤 log 對得回訊息，connector 的呼叫記下來

- 狀態：採用
- 日期：2026-12-26
- 相關：[0110](0110-agent-usage.md)（每則訊息的用量）、[0033](0033-claude-connector.md)（connector）

## 背景

AI 訊息失敗時，log 只有錯誤訊息，不知道是哪一則。Claude、ChatGPT 這些從 `/mcp` 連進來的 AI 呼叫了什麼工具，完全沒有紀錄。

## 決定與做法

- **log：** 未分類的失敗寫成 `AI 生成 failed: message <agent_jobs.id> (<範圍>, <模型>, ask <問了幾次>, <n> tool calls): <原因>`；供應商沒給原因也寫（`no reason given`）。生圖失敗與附件存不下也帶訊息的 id。key 照舊遮掉，不寫使用者的字、標題與工具的輸入；原因是供應商或 SDK 的錯誤訊息（最多 300 字），Claude 的 SDK 讀不懂工具呼叫時會引用那段輸入，先拿掉。供應商已經說明的失敗（額度用完、key 不對）照舊只存在那則訊息，不進 log。
- **connector 的呼叫：** 記在 `connector_calls`（schema v68）：時間、誰（和提議顯示的名稱一樣：Claude、ChatGPT；用 API token 的是「API token」）、工具名稱、成功與否、毫秒。**不記輸入與回答**；工具名稱是呼叫的人給的，不像工具名稱的記成 `?`。
- 在 transport 上看（`mcp/calls.ts`），不在每個工具裡記，所以輸入不對、沒有這個工具的呼叫也有；取消的、到連線結束都沒回答的記成失敗（工具可能已經做了）。記不下來時照樣回答，只寫一行 log。
- 留 90 天，和 connector 過期的連線一起定時清。還沒有畫面與 API，直接查資料庫。隱私權政策有寫。
- 測試：`server/test/http-agent-log.test.ts`、`http-mcp-calls.test.ts`；e2e：`connector`。
