# Podcast 訂閱與逐字稿：實作計畫

設計見 [2026-11-02-podcast-transcript-design.md](../specs/2026-11-02-podcast-transcript-design.md)。每個 task 都先寫會失敗的測試、看它失敗、再實作；做完跑 `npm test`、`npm run typecheck --workspaces --if-present`。

## Task 1：feed 解析出音檔、長度、逐字稿

- `FeedEntry` 加 `audio`、`durationSec`、`transcript`；沒有 link 時用音檔網址；有音檔時 `content` 退而用 `description`。
- 測試：`server/test/feed-parse.test.ts` 加 The Engineering Room 形狀的 fixture（enclosure、itunes:duration、沒有 link 的條目、`podcast:transcript` 多種 type）、Atom `rel="enclosure"`。

## Task 2：收件匣記住音檔（schema v19 的 `feed_items` 欄位）

- migration v19（`feed_items.audio_url`、`duration_sec`，`articles.audio_url`）；`addEntries` 存與補；`InboxItem.audio`。
- 收件匣畫面「🎧 N 分鐘」。
- 測試：repository 測試、migration 測試、`web/test` 收件匣元件。

## Task 3：podcast 條目存成文章

- `ArticleRecord.audioUrl`（SQLite、API、Notion `Audio URL`、`SCHEMA_VERSION` 12、重建）。
- `FeedService.saveItem`：有音檔走 podcast 路線（重抓 feed、說明轉 markdown、`audioUrl`）。
- `podcast:transcript`（JSON、VTT、SRT）轉成逐字稿 markdown（`domain/transcript.ts`，純函式），存文章時接上。
- 測試：`feed-service` 單元測試（假的 FeedReader）、`transcript.test.ts`、Notion 對應測試。

## Task 4：閱讀頁播放器

- `ArticleAudio`（原生 audio、速度、`MediaControl`）；`ArticleView` 的逐字稿跟隨改成不分影片音檔。
- 測試：`web/test`（時間、跳播、`transcript-now`）；e2e `reader` 情境加一篇有音檔的文章（本機假音檔）。

## Task 5：Groq 設定

- `shared` 型別、`GroqSettingsService`、`meta` 的 `groq.*`、`/api/settings/groq`、設定頁的區塊、假的 Groq（`web/e2e/fake-groq.ts`、`GROQ_BASE_URL`）。
- 測試：設定 service、路由（含訪客 401）、e2e 設定頁。

## Task 6：下載與切 MP3

- `safe-fetch` 的 `fetchToFile`（上限、逾時、IP 檢查）、`tmp/` 清理。
- `mp3-split.ts`（音框標頭、ID3、VBR、垃圾位元組），在 worker thread 跑。
- 測試：用程式產生的 MP3 音框（CBR、VBR、帶 ID3、夾雜垃圾）檢查切點都在音框邊界、開始秒數正確、每段 ≤ 上限。

## Task 7：`TranscriptionService`（Groq＋Claude 整理＋寫入）

- `SpeechToText` 介面與 Groq 實作；Claude 整理（名單、分份、檢查、退回不標人格式）；排隊、進度、取消、失敗訊息；寫入走 `editArticle`。
- API：`/transcribe`、`/transcription`、`/transcribe/cancel`（訪客 401）。
- 測試：service 單元測試（假的 SpeechToText 與 Translator 類介面）、domain 的段落檢查、路由測試。

## Task 8：閱讀頁「產生逐字稿」

- 按鈕、進度、錯誤、完成後重新載入；手機在 ⋯ 裡。
- e2e `podcast` 情境：假 feed（本機）→ 收件匣 → 存成文章 → 播放器 → 產生逐字稿（假 Groq、假 Claude）→ 點時間跳播。

## Task 9：文件與 review

- 更新 `CLAUDE.md`、`docs/backlog.md`（如有）、`docs/cli.md`（`think read` 帶 `audioUrl`）。
- `npm run e2e -w web -- privacy`、`perf` 確認沒變慢；請獨立 reviewer 審整個分支。
