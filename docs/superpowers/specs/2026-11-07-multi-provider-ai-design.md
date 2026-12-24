# AI 翻譯與白板 AI 可換用 GPT、Gemini：設計

2026-11-07，Paul 確認：e2e 案例照下面 9 條、Podcast 逐字稿整理跟著「AI 翻譯」的供應商、模型清單寫死在程式裡。

## 目標

1. AI 翻譯、白板 AI 都可以各自選供應商（Claude、OpenAI GPT、Google Gemini）、模型與 effort。
2. 每個供應商一把 key，存在伺服器、不回傳、不同步 Notion，存之前先試過。
3. 加第四家（例如 Grok、DeepSeek）時，只要加一個 adapter 與 shared 裡的一筆清單，不動 use case。

## 現況

- 白板 AI：已經有 `CanvasAssistant` 介面與 `ProviderKeys`（#118 就為這件事預留），只有 Claude 一個實作。
- AI 翻譯：`Translator` 介面本身不綁 Claude，但設定（`TranslatorSettings`、`TRANSLATE_MODELS`）寫死是 Claude 的模型；Podcast 逐字稿整理（`TranscriptOrganizer`）也借用翻譯的 Claude 設定。

## 設計

### 1. 共用的供應商清單（shared）

把 `ASSISTANT_PROVIDERS` 升級成全站的 `AI_PROVIDERS`（`shared/src/ai-providers.ts`）：每家有 `id`（`anthropic`、`openai`、`google`）、名稱、key 欄位名稱、模型清單（含每百萬 token 價格，給長文翻譯的費用預估用）、effort 清單與預設值。翻譯與白板 AI 都從這份清單選。

- 模型清單寫死在程式裡、版本固定（和現在一樣），實作時查各家官方文件確認目前的模型 id 與價格。
- effort 各家不同：Claude `low…max`、OpenAI `reasoning.effort`（這三個模型都收 `low…max`）、Gemini `thinkingLevel`（`low`／`medium`／`high`）。畫面只列選中那家的。

### 2. key 的存放

- `meta`：Claude 照舊 `ai.apiKey`（不搬，舊資料不用 migration），新增 `openai.apiKey`、`google.apiKey`。
- 設定頁的「AI」區塊改成：上面「API key」三列（Claude、OpenAI、Gemini，各自 keyHint、更換、移除），下面「AI 翻譯」與「白板 AI」各選供應商／模型／effort。沒有 key 的供應商在下拉選單裡標「（還沒設 key）」。
- API：`GET /api/settings/ai-keys`（只回 `{ provider, configured, keyHint }`）、`PUT /api/settings/ai-keys/<provider>`（先用該家的 models API 試，錯的回 `invalid_key`、不存）、`DELETE …/<provider>`。`PUT /api/settings/ai` 改成和白板 AI 一樣的 `{ provider, model, effort }`（key 不再從這裡設；CLI 不用這個 API）。全部只有擁有者，訪客同一個 401。

### 3. 翻譯的抽象化

- `TranslatorSettings` 改成 `{ provider, apiKey, model, effort }`；`TranslationService` 依 provider 拿對應的 `Translator`（和 `assistants` 一樣用一個 map）。
- 佔位符 `⟦n⟧` 的保護與 `restore` 檢查不動：各家模型保留佔位符的能力不同，現有的「不對就重翻、再不對就對半切」剛好兜住。
- 譯文的 `model` 欄位已經存模型 id，閱讀頁顯示時改查 `AI_PROVIDERS` 拿名稱。
- Podcast 逐字稿整理：跟著「AI 翻譯」選的供應商與模型（`TranscriptOrganizer` 也依供應商有各自的實作）。

### 4. 各家 adapter（`server/src/infrastructure/ai/`）

| | OpenAI | Gemini |
|---|---|---|
| 呼叫方式 | fetch（不用 SDK，不會從環境變數讀東西） | fetch |
| API | Responses API（`/v1/responses`，SSE） | `streamGenerateContent?alt=sse` |
| 白板 AI | function calling | function declaration |
| 試 key | `GET /v1/models/<預設模型>` | `GET /v1beta/models/<預設模型>` |
| 測試 | `OPENAI_BASE_URL` 指到 `web/e2e/fake-openai.ts` | `GEMINI_BASE_URL` 指到 `web/e2e/fake-gemini.ts` |

兩個 base URL 和 `ANTHROPIC_BASE_URL` 一樣只在非 production 讀，正式環境設了拒絕啟動；測試與 e2e **永遠不打到 OpenAI、Google**。OpenAI、Gemini 回 429 或 5xx 時和 Anthropic SDK 一樣再問兩次（1、4 秒後，`chat.ts` 的 `fetchRetried`）。錯誤都轉成現有的 `invalid_key`、`rate_limited`、`refused`、`too_big`、`error`。

### 5. 圖片輸入的差異

- 三家都收 JPEG、PNG、WebP；GIF：OpenAI 只收非動態、Gemini 不收。瀏覽器在縮圖時一律重新編碼成 JPEG（透明的 PNG 維持 PNG），伺服器不用管各家差異。
- 長邊 1568px、一則最多 5 張的限制三家都在範圍內，不改。

### 6. Tool schema 的差異（白板 AI 最大的風險）

`CANVAS_PLAN_SCHEMA` 用了 `anyOf`、`const`：

- OpenAI：strict 模式要求每個欄位都 required、不能有 `anyOf` 裡的部分寫法，所以用非 strict 的 function；反正伺服器的 `checkPlan` 會再擋一次。
- Gemini：用 function declaration 的 `parameters`（OpenAPI 子集），由 `geminiSchema` 轉：`const` 變成只有一個值的 `enum`、數字的 `enum` 寫進說明、不認得的鍵（`additionalProperties`）拿掉。
- 單元測試確認轉出來的 schema 保留每一種項目與必填欄位。
- 模型沒呼叫 tool 時，沿用現有的 `retry` 流程再問一次。

### 7. SVG

SVG 只是計畫裡的一個字串欄位，三家都一樣，照舊經過 `svg-clean.ts` 白名單。各家畫得好不好不同，不特別處理。

## 模型清單（2026-11-07 查官方文件）

- OpenAI：`gpt-6-luna`（US$0.10／0.50）、`gpt-6.1-sol`（2／10，預設）、`gpt-6-astra`（10／50）。
- Gemini：`gemini-3.5-flash-lite`、`gemini-3.8-flash`（預設）、`gemini-4-argon`，都已 GA。原本的 `gemini-3.5-flash` 已停用（Google 轉到 3.6 Flash）、`gemini-3.1-flash-lite` 2027-05-07 關閉、`gemini-3.1-pro-preview` 還是 preview，所以換掉。三個新的價格頁都還沒列：清單不寫價格，長文翻譯的確認框寫「官方還沒公布價格，無法預估費用」（`estimateTranslationCost` 回 `null`）。
- Claude：`claude-haiku-5-5`（0.1／0.5）、`claude-sonnet-5-5`（2／10，預設）、`claude-opus-5-5`（4／20）、`claude-fable-5-1`（10／50）。

## 不做

- 不從各家 API 動態抓模型清單（清單寫死，比較好測、費用預估也準）。
- 不做 OpenAI 相容的「自訂 endpoint」（Ollama、OpenRouter 等），之後要的話是另一個 adapter。
- 對話紀錄不跨供應商轉換：換供應商後同一個分頁的對話照樣送，只是文字。

## e2e 測試案例

新情境 `npm run e2e -w web -- ai-providers`，用假的 OpenAI 與 Gemini API：

1. 設定頁存 OpenAI key：假 API 接受 → 顯示 keyHint；重新整理後還在，回應裡沒有 key。
2. 設定頁存錯的 Gemini key：顯示「API key 不能用」，什麼都沒存。
3. AI 翻譯選 GPT：按「翻譯」→ 中文譯文出現，可切換原文／中文。
4. AI 翻譯選 Gemini：同上（含有提及與程式碼的文章，佔位符原樣還原）。
5. AI 翻譯選了沒設 key 的供應商：按「翻譯」提示去設定頁設 key。
6. 白板 AI 選 GPT：送「畫：{…}」→ 便利貼與箭頭出現在白板、重新整理後還在。
7. 白板 AI 選 Gemini：附一張圖並要一個 SVG → 圖與 SVG 都放上白板。
8. 翻譯與白板 AI 各用不同供應商（翻譯 Claude、白板 Gemini）：兩邊都各自打到對的假 API。

`privacy` 情境加一條：

9. 訪客打 `/api/settings/ai-keys*` 一律同一個 401。

## 實作計畫

見 [2026-11-07-multi-provider-ai.md](../plans/2026-11-07-multi-provider-ai.md)。
