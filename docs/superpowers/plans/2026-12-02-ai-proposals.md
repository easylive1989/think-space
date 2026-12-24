# AI 生成先提議、同意才套用：Task 1 的實作計畫

設計：[2026-12-02-ai-proposals-design.md](../specs/2026-12-02-ai-proposals-design.md)。每一步先寫會失敗的測試、看它失敗、再實作。

1. **幾處修改**：`shared/src/article-diff.ts`（`articleBlocks`、`articleHunks`、`articlePlaces`），測試 `shared/test/article-diff.test.ts`。
2. **資料**：schema v51 `agent_proposals`；`AgentProposalRecord` 與 `AgentRepository` 的 `pendingProposal`、`proposal`、`putProposal`、`endProposal`、`dropProposal`；刪對話串與清舊訊息時一起刪；`AgentJob.proposal`。
3. **文章的 host**：`server/test/agent-article-host.test.ts` 改成提議的行為（不寫文章、讀得到自己的提議、舊版本的提議過期、改回原樣收回、`apply`），再改 `agent-tools/article-agent.ts`。
4. **service 與 API**：`server/test/http-agent-article.test.ts`（套用與復原、拒絕、接著同一份提議、過期、跑著時不能決定、刪對話串、訪客 401），再加 `AgentJobService.proposal`／`applyProposal`／`rejectProposal`、`agent-routes.ts` 的三條路由、`domain/agent-job.ts` 的 `proposalLine`。`http-agent-media`、`http-agent-site` 的測試改成先套用。
5. **網頁**：`api/client.ts`、`ai/use-agent.ts`（`apply`、`reject`、`proposed`）、`ai/AgentPanel.tsx` 的提議卡、`reader/ReaderPage.tsx` 文章上方的提示、`i18n`（繁中、英文）、`styles.css`。
6. **e2e**：`agent-article`（設計第 4 節的 12 個案例，原本的案例改成先套用）、`privacy`、`export`、`ai-providers`。
7. **文件**：`CLAUDE.md` 的「AI 生成」。
8. 全部單元測試、typecheck、全部 e2e；獨立 reviewer 審整個分支；開 PR。

## Task 2：文章裡畫差異、一處一處決定（2026-12-02）

1. `shared/src/article-diff.ts`：`articlePicked`（測試先寫）。
2. 伺服器：`apply` 收 `only`、`seen`；文章的 host 只寫挑中的幾處；提議記 `declined`。測試在 `server/test/http-agent-article.test.ts`。
3. 網頁：`ai/proposal-review.ts`（`reviewOf`、`pickOf`、`decideRest`、`changedWords`，測試在 `web/test/proposal-review.test.ts`）、`ai/ProposalReview.tsx`、`ReaderPage` 的開關與寫入、面板卡片的「看差異」。
4. e2e：`agent-article` 的 `review()`（D1–D9）。

## Task 3：五種白板先提議、整批套用或拒絕（2026-12-02）

1. 伺服器：`agent-tools/board-writes.ts` 的 `writeBoard` 改成記進提議（`BoardProposal`、`onProposed`、`proposedBoard`、`applyBoard`），五個 agent 的讀取改讀「含提議的白板」，`space-agent.ts` 的 `apply`；`GET …/proposals/<pid>` 不回 `batches`。測試在 `server/test/http-agent-{space,mind,flow,classes,loops}.test.ts`。
2. `shared/src/board-proposal.ts`（`boardChanges`、`changeLabel`，測試先寫）、`BoardProposalView`。
3. 網頁：面板提議卡的變更清單（`AgentPanel.tsx` 的 `BoardProposalList`）、面板關著時白板上的提示（`diagram/use-diagram-agent.tsx`、`CanvasPage.tsx`）、空對話的說明。
4. e2e：`web/e2e/board-proposals.ts` 的 `boardProposalCases`（五種白板各跑一次）與 `applyProposal`；原本的案例改成先套用；`ai-providers`、`space-panel`、`privacy`。

## Task 4：四種圖在圖上標出差異，逐個拒絕

設計見 spec 第 7 節。

1. `shared/src/board-proposal.ts`：`declinedWith`、`withoutDeclined`（先寫測試）。
2. 伺服器：`AgentPick.declined`、`agentPickBody`、`agent-routes.ts` 依範圍檢查 `only`、`space-agent.ts` 的 `apply` 收 `only`（`http-agent-flow.test.ts`）。
3. 網頁：`diagram/board-review.ts`（`reviewItems`、`reviewSteps`、`reopened`、`reviewCss`，`web/test/board-review.test.ts`）、`use-diagram-agent.tsx` 的審查列、四個 page 畫提議後的圖、`ai/board-change-words.ts`、i18n、樣式。
4. e2e：`board-proposals.ts` 的 `diagramReviewCases`。
5. 文件、全部測試、獨立 review、PR。

## Task 5：自由白板的唯讀預覽層與標記

設計見 spec 第 8 節。

1. `web/src/ai/use-board-review.tsx`：把審查的狀態與審查列從 `use-diagram-agent.tsx` 搬出來共用（四種圖的行為不變）。
2. `web/src/canvas/proposal-preview.ts`（`proposalPreview`、`markAt`，先寫 `web/test/proposal-preview.test.ts`）。
3. `web/src/canvas/ProposalPreview.tsx`、`CanvasPage.tsx` 接上（提示與提議卡的「看差異」、`.canvas-page.reviewing`）、i18n、樣式。
4. e2e：`agent-canvas` 第 15 段，`boardProposalCases` 的自由白板也照預覽走。
5. 文件、全部測試、獨立 review、PR。

## Task 7、8：connector 與 CLI 也要同意，導覽列的「提議」

設計見 spec 第 10 節。

1. schema v52 `agent_jobs.source`；`AgentJobService.outside`／`proposed`／`waitingAll`；`application/outside-writes.ts`（`server/test/http-outside-proposals.test.ts`）。
2. `/mcp`：OAuth 連線一律提議、API token 用 `x-think-apply: yes` 直接寫；工具的回答與說明。
3. REST 的 `x-think-propose: yes`；CLI 的 `--yes`、`THINK_YES`（`cli/test/cli-proposals.test.ts`）。
4. `GET /api/proposals`、ribbon 的「提議」與 `/proposals`、各處寫出是誰提的。
5. e2e：`connector`、`cli`、`privacy`；文件、全部測試、獨立 review、PR。

## Task 6：自由白板逐個拒絕

設計見 spec 第 9 節。

1. `shared/src/board-proposal.ts`：`pointsAt` 認自由白板的綁定、容器與框，`withoutDeclined` 整理 `boundElements`（先寫測試）。
2. 伺服器：`space-agent.ts` 的 `apply` 不再擋自由白板的 `declined`（`http-agent-space.test.ts`）。
3. 網頁：`CanvasPage.tsx` 的 `canDecline`、`ProposalPreview.tsx` 畫出拒絕的樣子。
4. e2e：`agent-canvas` 的 P9。
5. 文件、全部測試、獨立 review、PR。

