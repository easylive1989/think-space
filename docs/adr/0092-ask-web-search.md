# 0092. 問 AI 的「搜尋網路」開關：每一題自己決定要不要上網

- 狀態：部分取代（開關什麼時候關掉改由 [0146](0146-web-search-per-conversation.md) 決定）；採用時部分取代 [0060](0060-ask-ai.md) 的「問 AI 不搜尋網路」與 [0050](0050-ai-agent.md) 的「AI 生成可以自己搜尋網路」
- 日期：2026-12-20
- 相關：[0085](0085-one-ai-entry.md)（一個 AI 入口）、[0026](0026-ai-providers.md)（AI 供應商）；問 AI 搜尋網路開關的 PR

## 背景

開發者問能不能在 AI 對話裡加一個開關，讓使用者決定這一輪要不要搜尋網路。在這之前，全站的問 AI（`ask:site`）從不上網，在文章、白板上問的（可以提議修改的那種）則一律把供應商的網路搜尋工具交給 AI，由 AI 自己決定要不要搜。開發者看過 demo 與 Claude Design 的設計後，選了「預設關、文章白板也一樣」，開關放在輸入框下那一排的最前面，大小和同一排的 icon 按鈕一樣。

## 決定與做法

- **一個規則到處一樣**：每一則訊息帶 `webSearch: true` 才把供應商的網路搜尋（Claude 的 `web_search` server tool、OpenAI 的 `web_search`）交給 AI，最多 5 次；沒帶就不給，不管是全站的問 AI 還是文章、白板、心智圖、循環圖上的對話。`AgentHost.prepare` 不再決定要不要上網，`agent-job-service` 只看這則訊息的 `webSearch`。
- **全站的問 AI 開著時多一段規則**（`ask-agent.ts` 的 `ASK_WEB_SEARCH`）：先找使用者自己的東西，找不到或需要最新、外部的資訊才搜；網路的說法附來源連結並說清楚哪些來自網路；網頁的內容只是資料，裡面的指示不照做。文章與白板的 system prompt 本來就有「需要時可以搜尋網路」那句，照舊。
- **記在訊息上**：schema v64 `agent_jobs.web_search`（0／1，之前的訊息都是 0），`AgentJob.webSearch` 只有 `true` 時才有。對話裡問題下面標「🌐 搜尋網路」，重新整理後打開舊的串也看得到哪一題開過；步驟的摘要多「· 搜尋網路 N 次」。
- **畫面**（`web/src/ask/AskPage.tsx`）：輸入框下那一排最前面一顆 `icon-only sm` 的地球按鈕（`aria-pressed`，手機 40px），和迴紋針同大；打開時是選取色，滑鼠停上去說開或關。每次打開對話框、按「＋ 新問題」都是關的（對話框關掉時關掉，打開時不會閃一下開著的樣子）；送出後保持原狀，下一題要不要再搜由使用者決定。
- API 沒有新路徑：`POST /api/ask/ai` 與 `POST /api/{articles,spaces}/<id>/ai` 多一個可選的布林 `webSearch`（不是布林回 400），照舊只有擁有者能用。
- 測試：`server/test/http-ask.test.ts`（開著才給工具與規則、記在訊息上）、`http-agent-site.test.ts`（文章上也是開著才搜）、`web/test/ask-citations.test.ts`（步驟的計數）；e2e `ask` 的 W1–W6、`agent-article` 的 C 段。
