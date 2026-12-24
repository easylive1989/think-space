# AI 翻譯文章

2026-11-01，Paul：「我希望新增 AI 翻譯功能，使用者可以在設定中指定 claude api key 與模型和 effort，然後在文章頂部新增一個翻譯功能，按下之後就可以翻譯該篇文章，翻譯成繁體中文。系統會保存中文版也會保存英文版，使用者可以切換。」討論後的決定（八題都照建議）：

1. API key 存在伺服器，只寫不讀；由伺服器呼叫 Claude。不同步到 Notion（重建後要重填）。模型與 effort 也存在伺服器。
2. 模型：Haiku 5.5、Sonnet 5.5（預設）、Opus 5.5；effort：low、medium（預設）、high、xhigh、max。
3. 伺服器在背景翻，長文章切段；譯文一段一段出現在畫面上；離開頁面也會翻完並存下。
4. 保留 markdown、提及、變色、圖片、連結網址；程式碼不翻；YouTube 逐字稿的時間照留；台灣用語。
5. 文章頂端「原文／中文」切換，翻好後預設顯示中文，每篇記住上次看哪一版（這台裝置）。譯文存進 SQLite 與 Notion，全域搜尋搜得到。
6. 譯文不能手動編輯。原文改過，中文版上方顯示「原文已更新」與「重新翻譯」。
7. 只能在原文上畫線；中文版不畫、不顯示畫線。
8. 所有文章與筆記都有翻譯按鈕（已經是中文也能按）。

之後追加（同一天）：CLI 也能翻譯；API key 額度用完時，可以在本機用別的 AI 模型翻好，再用 CLI 上傳。決定：

- 指令 `think article translate`（伺服器用 key 翻，等翻完）、`think article translation`（印出譯文）、`think article translation set`（上傳）。
- 上傳的 `--base` 比目前 version 舊：照樣收下，顯示「原文已更新」。
- 伺服器檢查原文的提及 id 在譯文裡都還在，少了就拒絕（`--force` 硬傳）。
- `--model` 自由填，沒填記成 `local`，閱讀頁顯示「本機」。
- 翻譯規則寫成 skill `skills/think-space-translate`，讓其他 AI 照著用 CLI 翻譯。

## 2026-11-17 改版：譯文直接取代原文

Paul：「把切換原文與中文的功能拿掉吧，翻譯就直接取代原文就好，這樣 db 是不是也不用多存資料了？」討論後的決定：

1. 翻好的中文**取代文章的標題與內文**（一般的修改，`version` +1），原文不保留；需要原文就重新剪輯或存一次網址。不另外跳確認。
2. 已經存著的譯文：刪掉、保留原文（schema v40，搜尋索引改回只有原文）。`article_translations` 表留著不用（migration 只往後加）。
3. 原文上的畫線會找不到位置（「原文已改」），目前沒有這種文章，先不處理。
4. 翻過的文章可以再翻（翻的是現在的內容）；只翻「未分類」的限制照舊。
5. 拿掉：「原文／中文」切換（擁有者與訪客）、「刪除翻譯」（畫面、`DELETE …/translation`、`think article translation delete`）、「原文已更新」「重新翻譯」「由 … 翻譯」、`think article translation`（印譯文）、`--model`、connector `read_article` 的 `translation`。
6. `think article translation set` 也是取代原文，`--base` 不是目前的版本就是 409 `conflict`、什麼都不寫。
7. 翻譯時文章被改過：翻譯失敗、不蓋掉那次修改；正在編輯的草稿存檔時照一般衝突處理。

下面是 2026-11-01 的原始設計，和上面不同的地方以上面為準。

## 設定：`/settings` 的「AI 翻譯」區

- 欄位：API key（密碼欄，已設定時顯示「已設定 sk-ant-…末四碼」與「更換」「移除」）、模型（下拉）、effort（下拉）。
- 存檔時，有新的 key 就先用它呼叫一次 Models API（`models.retrieve(<模型>)`）確認可用；不行回 400 `invalid_key`，畫面顯示「這個 API key 不能用」，不存。
- 這一區和其他設定不同，存在伺服器（畫面上註明「存在伺服器，每台裝置共用」）。
- API（只有擁有者，訪客一律同一個 401）：
  - `GET /api/settings/ai` → `{ configured: boolean; keyHint?: string; model: TranslateModel; effort: TranslateEffort }`，**永遠不回 key**。
  - `PUT /api/settings/ai` `{ apiKey?: string; model; effort }`：沒帶 `apiKey` 就不動 key。
  - `DELETE /api/settings/ai/key`：移除 key。
- 存在 SQLite 的 `meta`（`ai.apiKey`、`ai.model`、`ai.effort`），和 Notion 的資料庫 id 放在一起；VPS 上的 SQLite 本來就和 `.env` 一樣只有伺服器讀得到。key 不寫進 log、不進錯誤訊息、不進 outbox。
- 型別與允許的值在 `shared/src/translation.ts`：`TRANSLATE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]`、`TRANSLATE_EFFORTS = ["low", "medium", "high", "xhigh", "max"]`。

## 資料：`article_translations`（schema v18）

```sql
CREATE TABLE article_translations (
  article_id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
  source_version INTEGER NOT NULL,   -- 翻的是文章的哪個 version
  model TEXT NOT NULL, created_at INTEGER NOT NULL);
```

- 獨立的表，不放進 `articles`：文章清單不用讀它；寫譯文不 bump 文章的 `version`、不改 `updatedAt`，所以不會和編輯器的自動存檔撞衝突。
- 只存翻完的譯文；翻譯中的進度只在記憶體（見下方）。重新翻譯翻完才蓋掉舊的，失敗或伺服器重開時舊的照樣留著。
- 刪文章時譯文留在表裡（和文章一樣是軟刪除，讀不到）。
- `ArticleRecord` 加 `translation?: { title; body; sourceVersion; model; createdAt }`（只有 `GET /api/articles/<id>` 帶，清單不帶）。`stale` 由畫面比較 `sourceVersion !== version`。
- 搜尋：`indexArticle` 寫進 `search_docs` 的文字改成「標題＋內文＋譯文標題＋譯文」，譯文寫入時也重新索引。提及只從原文讀（譯文裡的提及是原文照抄的，不重複算）。
- 大小：原文與譯文合起來仍要在 `ARTICLE_BODY_MAX_BYTES` 內（Notion 附檔放得下）；超過的文章不能翻（400 `too_long`，畫面說「這篇太長，沒辦法翻譯」）。

## 翻譯流程

### API

- `POST /api/articles/<id>/translate`：開始翻（已經在翻就回目前的進度，不另外開）。沒有 key 回 409 `no_api_key`。回 `TranslationProgress`。
- `GET /api/articles/<id>/translation`：`TranslationProgress`。
- `POST /api/articles/<id>/translate/cancel`：取消正在翻的（已存的譯文不動）。
- `PUT /api/articles/<id>/translation` `{ title?, body, base, model?, force? }`：上傳在別處翻好的譯文（CLI），取代原本的、停掉正在跑的。`base` 大於目前 version 時記成目前的 version。少了原文的提及回 409 `{ error: "mentions_changed", missing }`；放不下回 413 `too_long`。
- 都只有擁有者；訪客一律同一個 401；不存在的文章 404。

```ts
type TranslationProgress =
  | { state: "idle" }
  | { state: "running"; done: number; total: number; title?: string; body: string /* 已翻好的開頭幾段 */ }
  | { state: "failed"; reason: "invalid_key" | "rate_limited" | "refused" | "too_long" | "error"; message: string };
```

- 畫面每 1 秒問一次 `GET …/translation`，把 `body` 畫在中文版上，`done/total` 顯示「翻譯中 3/8」。`state` 從 `running` 變成 `idle` 時重新讀文章，拿到存好的譯文。
- 失敗的狀態保留到下次按翻譯（或伺服器重開）。

### `TranslationService`（application）

- 只認得 `application/translator.ts` 的 `Translator` 介面：`translate(input: { text: string; title: string; kind: "title" | "body" }, settings, signal): Promise<string>`；測試給假的。實作在 `infrastructure/ai/claude-translator.ts`。
- 一篇文章同時只有一個工作（`Map<articleId, Job>`），整台伺服器同時最多 2 篇在翻。
- 步驟：
  1. 讀文章與設定，記下 `version`。
  2. 切段（`domain/translation.ts` 的 `splitForTranslation`，純函式）：以空行分開的區塊為單位，湊到約 6000 字元一段；fenced code block、表格不切開；單一區塊太長就照句子切。
  3. 標題一個呼叫、每段一個呼叫，最多 3 個同時跑；畫面上的 `body` 只放「從頭連續翻好的幾段」，所以字永遠是照順序出現。
  4. 每段失敗時重試一次（SDK 本身對 429、5xx 另有 2 次重試）；還是失敗就整個工作失敗，舊譯文不動。
  5. 全部翻好，在一個 transaction 寫 `article_translations`、重新索引、排進 outbox（`article`），`source_version` 是第 1 步記下的 `version`（翻譯途中原文被改了，就會顯示「原文已更新」）。

### 保護不該翻的東西

送出前把下面這些換成佔位符 `⟦0⟧`、`⟦1⟧`…，翻完再換回去（`domain/translation.ts` 的 `protect`、`restore`），所以它們一個字都不會變：

- fenced code block 與行內 `code`
- 提及 `[[id|顯示文字]]`（顯示文字照原文）
- 圖片 `![…](…)` 整個、連結的網址部分（`[文字](網址)` 只翻文字）、裸網址
- 跳脫的 `\[[`、`\{{`
- 變色 `{{red|` 與 `}}`（中間的字照翻）
- YouTube 逐字稿每段開頭的粗體時間（`transcriptLines` 認得的格式）

翻完檢查每個佔位符都剛好出現一次；少了或多了就把那段重翻一次，還是不對就失敗（`error`，「翻譯結果格式不對，請再試一次」）。

### 呼叫 Claude（`claude-translator.ts`）

- `@anthropic-ai/sdk`（server 的 dependency），`new Anthropic({ apiKey })`，每次用當下的設定建。
- `client.messages.stream({ model, max_tokens: 32000, thinking: { type: "adaptive" }, output_config: { effort }, system, messages }).finalMessage()`，串流避免長段落逾時。
- system prompt：翻成台灣用語的繁體中文、保持 markdown 結構與段落數、佔位符原樣保留、只輸出譯文、專有名詞第一次出現時附原文。文章標題放在 prompt 裡當上下文。
- Sonnet 5.5、Opus 5.5 加上 refusal fallback（`betas: ["server-side-fallback-2026-07-01"]`、`fallbacks: "default"`）；最後還是 `stop_reason: "refusal"` 就失敗（`refused`）。`stop_reason: "max_tokens"` 把那段再切一半重翻。
- 錯誤對應：`AuthenticationError`、`PermissionDeniedError` → `invalid_key`；`RateLimitError` → `rate_limited`；其他 → `error`（訊息不帶 key）。
- `ANTHROPIC_BASE_URL` 只給 e2e 用（指到假的 Messages API），正式環境不設。

## 畫面：閱讀頁

- `ArticleTop` 加一個「翻譯」按鈕（桌機在「編輯」左邊；手機在 ⋯ 裡）：
  - 還沒設定 key：按了顯示「先到設定填 Claude API key」與到 `/settings` 的連結。
  - 沒有譯文：按了開始翻，自動切到中文版。
  - 有譯文：按鈕變成「原文／中文」切換；⋯ 裡多「重新翻譯」。
  - 文章很長（超過 30,000 字元）時先 `confirm`：「這篇大約 N 萬字，用 <模型> 翻譯大約 US$X，要翻嗎？」（`shared/src/translation.ts` 的 `estimateCost`，價格寫死在那裡，粗估）。
- 中文版：
  - 用 `renderMarkdown` 畫譯文（和原文同一套，提及、變色、YouTube 影片與逐字稿時間都照常）；標題換成譯文標題。
  - 不畫畫線、選字不出現 `HighlightMenu`；右欄「畫線」照常列出，點一條就切回原文並捲到那裡。「大綱」用譯文的標題。
  - 原文改過（`sourceVersion !== version`）：上方一條「原文已更新」與「重新翻譯」。
  - 翻譯中：上方「翻譯中 3/8」與「取消」，已翻好的段落在下面。失敗：顯示原因與「再試一次」。
- 「編輯」一律編輯原文（在中文版按會切回原文）。
- 記住看哪一版：`reader/translation-view.ts`，localStorage 一個 map（文章 id → `"original" | "translation"`，最多留 500 篇），沒有記錄而有譯文時顯示中文。

## CLI 與 skill

- `think article translate <文章>`：`POST …/translate` 後每 2 秒問一次進度（stderr 印「翻譯中 3/8…」），翻完印出 `{ id, title, version, url, translation: { …, stale } }`；失敗 exit 1，JSON 的 `error` 是失敗原因（`no_api_key`、`rate_limited`、`invalid_key` 時提示改走本機翻譯）。
- `think article translation <文章>`：同樣的輸出，沒有譯文是 `translation: null`。
- `think article translation set <文章> --base <version> [--title] [--text|--file|--stdin] [--model] [--force]`。CLI 的指令名稱可以是三個字（`main.ts` 的 `findCommand`）。
- `skills/think-space-translate/SKILL.md`：兩種方法（伺服器翻、自己翻再上傳）與翻譯規則（和伺服器的 system prompt 相同，但本機模型看到的是原本的 markdown，沒有佔位符，所以規則逐項列出哪些要照抄）。

## Notion

- 「Think Articles」加 `Translation`（rich_text）、`Translation Title`、`Translation Of`（number，source_version）、`Translation Model`（select 或 text）、`Translation Length`（number）（`SCHEMA_VERSION` 11）。
- 放得下就放屬性；放不下時 `Content` 附檔的 JSON 變成 `{ body, translation? }`（`decideArticleStorage` 以兩者合起來判斷）。
- 重建時讀回譯文寫進 `article_translations`；舊的頁面沒有這些欄位就是沒有譯文。

## 隱私

- 新的 API 全部 `requireOwner`，訪客一律同一個 401（加進 `privacy` e2e）。文章本來就只有擁有者能看，譯文跟著文章走。
- `GET /api/settings/ai` 不回 key；回應、log、錯誤都不帶 key。

## 效能

- 首頁、畫布、訪客頁面不受影響（SDK 只在伺服器）。閱讀頁多一個 1 秒一次的輪詢，只在翻譯中。
- 翻譯在 Claude 那邊跑，伺服器只等網路；切段與佔位符是線性時間的字串處理，不需要 worker thread。

## 測試

- domain：`splitForTranslation`（code block、表格不切、長區塊切句）、`protect`／`restore`（各種要保護的東西、佔位符檢查）、`estimateCost`。
- application：`TranslationService` 配假的 `Translator`：順序、並行上限、重試、失敗不蓋舊譯文、翻譯途中原文改了、取消、同一篇不重複開工作。
- infrastructure：`claude-translator.ts` 對 SDK 的錯誤對應（假的 fetch）。
- http：設定 API 不回 key、驗證 key、訪客 401、`no_api_key`、`too_long`。
- Notion：`articleToProps`／`propsToArticle` 帶譯文、附檔 JSON、重建。
- web：設定區、切換、翻譯中的畫面、記住版本。
- e2e：`npm run e2e -w web -- translate`，伺服器的 `ANTHROPIC_BASE_URL` 指到 harness 起的假 Messages API（照段回固定的「中文」，可以故意慢一點看進度）；`privacy` 加上新的 API。
