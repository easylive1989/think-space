# AI 簡介：實作計畫

設計見 [../specs/2026-12-03-inbox-ai-brief-design.md](../specs/2026-12-03-inbox-ai-brief-design.md)。Paul 確認過 e2e 的案例（2026-12-03）。

1. shared：`brief.ts`（常數、預設 prompt、型別、`briefBlocks`），`ArticleRecord.brief`。
2. domain（TDD，`test/domain/brief.test.ts`）：`briefMaterial`、`briefAsk`、`briefText`；`setArticlePublication` 拿掉 `brief`；錯誤 `invalid_prompt`。
3. SQLite：schema v55 `articles.brief`，repository 讀寫、`AnyArticleRepository.setBrief`（不動 `version`、`updated_at`）。
4. application：`createBriefSettingsService`（`createAiChoiceService` 加 `defaultModels`，`brief.prompt`）、`createBriefService`（背景、3 篇同時、取消、失敗）。
5. infrastructure：`claude-brief.ts`、`chatBriefWriter`；組裝（`services.ts`、`workspace.ts`、`boot.ts`）。
6. http（TDD，`test/http-brief.test.ts`）：`brief-routes.ts`、`/api/settings/brief`。
7. 網頁：api client、`use-brief.ts`、`ArticleBrief.tsx`（`ArticleBrief`、`ArticleSummary`）、`InboxArticle.tsx` 的按鈕、`ArticleView` 的 `lead`、`ReaderPage.tsx` 的摘要、設定頁的 `BriefPrompt`、i18n、樣式。
8. 假的 AI 與 e2e：`fake-claude.ts`／`fake-openai.ts` 的簡介、`inbox-brief`、`privacy`、`trial`。
9. 文件：CLAUDE.md、隱私權政策。
