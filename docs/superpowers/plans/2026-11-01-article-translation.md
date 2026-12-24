# AI 翻譯文章：實作計畫

設計：[docs/superpowers/specs/2026-11-01-article-translation-design.md](../specs/2026-11-01-article-translation-design.md)。每一步先寫會失敗的測試。

1. shared：`shared/src/translation.ts`（模型、effort、`TranslationProgress`、`AiSettingsView`、`estimateCost`）；`ArticleRecord.translation?`。
2. server domain：`domain/translation.ts` 的 `splitForTranslation`、`protect`、`restore`（純函式，`test/domain/translation.test.ts`）。
3. server：AI 設定。`meta` 的讀寫（`infrastructure/sqlite/ai-settings.ts`）、`application/ai-settings-service.ts`（換 key 時驗證）、`http/settings-routes.ts`；測試含訪客 401、不回 key。
4. server：schema v18 `article_translations`、`ArticleRepository` 讀寫譯文、`indexArticle` 加譯文。
5. server：`application/translator.ts` 介面與 `TranslationService`（工作表、切段、並行、重試、取消、存檔）；配假的 Translator 測試。
6. server：`infrastructure/ai/claude-translator.ts`（`@anthropic-ai/sdk`、串流、fallback、錯誤對應）；`http/reading-routes.ts` 加 translate／translation 三個 API；接進 `services.ts`。
7. server：Notion 譯文欄位（`SCHEMA_VERSION` 11、`articleToProps`、`propsToArticle`、附檔 JSON、重建）。
8. web：`api/client.ts`；設定頁「AI 翻譯」區；測試。
9. web：閱讀頁的翻譯按鈕、原文／中文切換、翻譯中與失敗、原文已更新、中文版不畫畫線、記住版本；測試。
10. e2e：`translate` 情境（假的 Messages API）、`privacy` 加新的 API；`perf` 確認沒變慢。
11. 文件：CLAUDE.md、AGENTS.md、docs/backlog.md。獨立 reviewer 審分支，開 PR。
