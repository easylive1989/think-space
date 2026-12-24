# AI 翻譯與白板 AI 可換用 GPT、Gemini：實作計畫

設計：[2026-11-07-multi-provider-ai-design.md](../specs/2026-11-07-multi-provider-ai-design.md)。每個 Task 先寫會失敗的測試。

## Task 1：供應商清單、key 存放、設定 API
- `shared/src/ai-providers.ts`：`AI_PROVIDERS`（模型、價格、effort），`ASSISTANT_PROVIDERS` 改用它；`keyHint` 認得各家的開頭。
- `application/ai-keys.ts`（`AiKeysService`：`view`、`set`（先試）、`remove`、`key`）、`infrastructure/sqlite/ai-keys-store.ts`（`ai.apiKey`、`openai.apiKey`、`google.apiKey`）。
- `GET /api/settings/ai-keys`、`PUT`／`DELETE /api/settings/ai-keys/<provider>`；`PUT /api/settings/ai` 改成 `{ provider, model, effort }`。
- 白板 AI 的 `ProviderKeys` 改讀 `AiKeysService`。

## Task 2：設定頁
- 「AI」區塊：三把 key 的列表，翻譯與白板 AI 各選供應商、模型、effort（沒 key 的標出來）。

## Task 3：翻譯依供應商
- `TranslatorSettings` 帶 `provider`，`TranslationService`、`TranscriptionService` 依供應商拿 `Translator`、`TranscriptOrganizer`；譯文的模型名稱、長文費用預估改查 `AI_PROVIDERS`。

## Task 4：OpenAI
- `infrastructure/ai/openai-*.ts`（翻譯、整理、白板 AI，schema 轉換）、`web/e2e/fake-openai.ts`、`OPENAI_BASE_URL`（只在非 production）。

## Task 5：Gemini
- `infrastructure/ai/gemini-*.ts`、`web/e2e/fake-gemini.ts`、`GEMINI_BASE_URL`。

## Task 6：e2e（`ai-providers`、`privacy`）、CLAUDE.md、獨立 reviewer
