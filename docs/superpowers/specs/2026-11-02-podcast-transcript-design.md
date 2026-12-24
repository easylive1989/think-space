# Podcast 訂閱與逐字稿

2026-11-02，Paul：「你有辦法處理 https://media.rss.com/theengineeringroom/feed.xml 這種 podcast 的訂閱嗎？希望跟 youtube 一樣用 embed 的方式然後截取逐字稿。」

## 現況與限制

- 這個 feed 是 RSS 2.0＋`itunes:`＋`podcast:` namespace。每集一個 `<enclosure type="audio/mpeg">`（47–73 分鐘、45–70MB）、`itunes:duration`（秒）、`<description>`（HTML 節目說明，約 2KB），**沒有 `content:encoded`、沒有 `podcast:transcript`**。`<link>` 是 rss.com 的單集頁。
- 現在「存成文章」會去抓 `<link>` 的網頁（rss.com 的單集頁），拿到的是網頁的雜訊，沒有音檔，也沒有逐字稿。
- Claude API 不能聽音檔，逐字稿要靠語音轉文字服務。

## 討論後的決定

1. 轉文字用 **Groq**（Whisper），API key 和模型放在設定頁，和 Claude key 一樣存在伺服器、不回傳、不同步到 Notion。
2. **按了才轉**：閱讀頁的「產生逐字稿」，和「翻譯」一樣，避免每集都花錢。
3. **不存音檔**：只記音檔網址，播放時直接串流 podcast 主機的檔案。主機之後刪了檔案，就只剩逐字稿。
4. **標出說話的人**（2026-11-04 拿掉：Claude 只整理段落，不再猜主持人或來賓）：Groq 不分辨說話的人，所以請 Claude 依節目說明與內容猜換人的地方、換成真名，順便把 Whisper 很碎的句子併成段落。Paul 接受「盡量猜、可能有錯」（每段時間都在，可以點回去聽）。
5. **只做收件匣**：先不支援貼 Apple Podcasts、Spotify 的單集網址。
6. 超過 Groq 單檔上限（免費 25MB、dev 100MB）的 MP3：**伺服器自己下載、在音框邊界切段再送**，免費方案也能轉、不限長度，不用 ffmpeg。不是 MP3 的（m4a 等）25MB 以內照送，超過就回「不支援」。
7. feed 自己附了 `podcast:transcript`（SRT、WebVTT、JSON）就用它，不花錢，存成文章時一起存。

## 整體流程

```
收件匣條目（有 enclosure）
  └─「存成文章」→ 文章：標題、節目說明、source_url＝單集頁（沒有就用音檔網址）、audio_url
                  └─ feed 有 podcast:transcript → 下載轉換，直接接在內文後面
閱讀頁
  ├─ 頂端固定的播放器（瀏覽器的 audio）
  └─「產生逐字稿」（有 audio_url、內文還沒有逐字稿時）
        └─ TranscriptionService（背景）：下載 → 切段 → Groq → Claude 整理 → 接在內文後面
```

逐字稿寫進文章內文，格式和 YouTube 一樣，所以現有的功能都照用：

```markdown
## Transcript

**0:00** · **Dave Farley**：Hello and welcome to the Engineering Room…

**1:12** · **Patrick Debois**：Thanks for having me…
```

- 閱讀頁的 `transcriptLines` 認得「`Transcript` 標題後面、以粗體時間開頭的段落」：點時間跳播、播放時標出正在講的那段（`transcript-now`）、自動捲動（`followBy`）都照用。
- 搜尋、畫線、提及、AI 翻譯都直接吃內文。翻譯的 `protect` 已經保護逐字稿時間與 `## Transcript`，說話的人的名字會被當成一般文字翻（名字通常保留原文）。

## 資料

### feed 解析（`infrastructure/web/feed-parse.ts`）

`FeedEntry` 加：

- `audio?: { url: string; type?: string; bytes?: number }`：第一個 `type` 是 `audio/*` 的 `<enclosure>`（沒有 type 時看副檔名 `.mp3`、`.m4a`、`.ogg`…）。也收 Atom 的 `<link rel="enclosure">`。
- `durationSec?: number`：`itunes:duration`（秒數，或 `h:mm:ss`、`mm:ss`）。
- `transcript?: { url: string; type: string }`：`podcast:transcript`，挑 `application/json` > `text/vtt` > `application/x-subrip`／`application/srt`（`text/html`、`text/plain` 不收：沒有時間）。
- `content`：有 `audio` 時，沒有 `content:encoded` 就用 `description`（podcast 的 description 就是完整的節目說明，不是開頭摘要）。
- 條目沒有 `<link>` 但有音檔時，`url` 用音檔網址（很多 podcast feed 沒有 link，現在這種條目會被丟掉）。

### 收件匣（schema v19）

```sql
ALTER TABLE feed_items ADD COLUMN audio_url TEXT;
ALTER TABLE feed_items ADD COLUMN duration_sec INTEGER;
```

- `InboxItem` 帶 `audio?: { durationSec?: number }`（不給網址，畫面只要知道是 podcast）。收件匣在標題下的「網站 · 日期」後面加「🎧 73 分鐘」。
- 已經在收件匣的舊條目：下一次抓 feed 時 `addEntries` 對已存在的條目補上 `audio_url`、`duration_sec`（只補空的）。

### 文章（schema v19）

```sql
ALTER TABLE articles ADD COLUMN audio_url TEXT;
```

- `ArticleRecord.audioUrl?: string`。存 podcast 條目時由伺服器設；2026-11-04 起擁有者也能用 `PATCH /api/articles/<id>` 的 `audioUrl` 或 `think article update --audio` 設定（給手動建立的集數，以及 feed 回 304、沒補到音檔的舊條目）。不 bump version。
- Notion「Think Articles」加 `Audio URL`（url 屬性），`SCHEMA_VERSION` 12；重建時還原。
- 同一網址只存一次：仍用 `source_url`（單集頁網址）判斷。

### 存成文章（`FeedService.saveItem`）

條目有 `audio_url` 時不抓網頁，改成：

1. 重抓 feed（沿用 `entryContent` 的做法，收件匣本來就不存全文），找到這個條目。
2. 節目說明（HTML）走 `clipArticle` 的選取模式轉 markdown（Defuddle，在 `parse-worker.ts` 裡跑，`[[`、`{{` 跳脫）。
3. 新文章：標題、說明、`sourceUrl`、`audioUrl`。說明是空的也照存（只有播放器）。
4. 條目有 `podcast:transcript`：用 `safe-fetch` 下載（2MB、10 秒），在 worker 裡轉成上面的 markdown 格式接在說明後面（JSON 與 VTT 的 `<v 名字>` 帶說話的人，SRT 沒有；相鄰同一人、間隔不到 2 秒的併成一段，一段最多約 60 秒）。失敗就不接，文章照存，之後可以按「產生逐字稿」。
5. 重抓 feed 失敗、或 feed 裡已經找不到這個條目：用收件匣存的標題、`audio_url`，說明空白，照樣存。

### 設定：`/settings` 的「語音轉文字（Groq）」區

- 欄位：Groq API key（同 Claude key：已設定時顯示末四碼、「更換」「移除」）、模型：`whisper-large-v3`（預設，US$0.111／小時）、`whisper-large-v3-turbo`（US$0.04／小時，準確度差一點）。
- 換 key 時先打 `GET https://api.groq.com/openai/v1/models` 確認可用，不行回 400 `invalid_key`。
- 存在 SQLite `meta`：`groq.apiKey`、`groq.model`。不同步、不回傳、不寫 log。
- API（只有擁有者，訪客同一個 401）：`GET /api/settings/groq`、`PUT /api/settings/groq`、`DELETE /api/settings/groq/key`，形狀照 `/api/settings/ai`。

## 產生逐字稿：`TranscriptionService`

照 `TranslationService` 的樣子：一篇一個背景工作，進度只在記憶體，全部做完才寫入；失敗、取消、伺服器重開都不動文章。全站同時只跑一個（下載的暫存檔大），第二篇按了排隊（進度顯示「排隊中」）。

API（只有擁有者，訪客同一個 401）：

- `POST /api/articles/<id>/transcribe` → 進度。文章沒有 `audioUrl` 回 400 `no_audio`；沒設 Groq key 回 400 `no_groq_key`；已經有逐字稿回 409 `has_transcript`。
- `GET /api/articles/<id>/transcription` → `{ state: "idle" } | { state: "queued" } | { state: "running", step: "download" | "transcribe" | "organize", done, total } | { state: "failed", reason, message }`。
- `POST /api/articles/<id>/transcribe/cancel`。

步驟：

1. **下載**：`safe-fetch` 新增 `fetchToFile`：只准 http(s)、連線時檢查 IP、每跳轉址都查（同現有規則），串流寫到 `FILES_DIR/tmp/<隨機>.audio`，上限 **500MB**、整體 **10 分鐘**；做完（不論成敗）刪掉。開機時清掉 `tmp/` 裡留下的。
2. **切段**（`infrastructure/audio/mp3-split.ts`，在 worker thread 跑）：
   - 看開頭位元組判斷格式：ID3 或 MPEG 音框同步碼是 MP3；其他格式 ≤ 25MB 整個送，超過回 `unsupported_audio`。
   - 跳過 ID3v2，逐一讀音框標頭（MPEG 版本、layer、bitrate、取樣率、padding）算出每個音框的長度與秒數，在音框邊界切成每段 ≤ 20MB（低於免費方案的 25MB），記下每段的開始秒數。VBR 也對，因為是一個一個音框加起來。
   - 讀不到音框同步碼的垃圾位元組（中間插的廣告標籤等）跳過到下一個同步碼。
3. **轉文字**（`application/speech-to-text.ts` 的 `SpeechToText` 介面；實作 `infrastructure/ai/groq-speech.ts`，用 `fetch` 打 OpenAI 相容的 `/openai/v1/audio/transcriptions`，multipart，`response_format=verbose_json`、`timestamp_granularities[]=segment`、`temperature=0`）：
   - 一次 2 段同時送（Groq 每分鐘 20 個 request，夠用）；每段的 segment 時間加上這段的開始秒數。
   - 429 照 `retry-after` 等了再送（最多 3 次）；401 → `invalid_key`；其他錯誤重試一次。
   - 語言不指定，讓 Whisper 自己判斷（中文 podcast 也行）。
4. **整理**（Claude，用「AI 翻譯」的 key、模型與 effort；沒設 Claude key 就跳過這步）：
   - 先送節目標題、說明與逐字稿開頭約 3000 字，請 Claude 回說話的人的名單（主持人、來賓）。
   - 再把 Whisper 的 segment（`[秒數] 文字`）照時間切成約 6000 字一份，最多 3 份同時送，每份帶名單，請 Claude 回 `**時間** · **名字**：段落`：只能用輸入裡出現過的時間當段落開頭、依時間排序、不改寫內容（只補標點、併句子）。
   - 檢查：每段的時間是輸入裡的、遞增；輸出的字數（去掉標記）在輸入的 85%–115% 之間。不對重送一次，再不對這一份就用下面的「不標人」格式。
   - 不標人的格式（沒 Claude key 或整理失敗）：把相鄰的 segment 併成約 30 秒一段，`**時間** · 文字`。
5. **寫入**：在同一個 transaction 讀最新的文章，內文最後接上 `\n\n## Transcript\n\n…`，`version + 1`、更新 `updatedAt`、排進 outbox（和一般編輯一樣，走 `editArticle`，base 用當下的版本，所以使用者這時候改過的內容不會被蓋掉）。內文已經有 `## Transcript` 就不寫（回 `has_transcript`）。太大（`fitsArticleBody` 不過）回 `too_long`。

失敗的原因與訊息：

| reason | 訊息 |
|---|---|
| `invalid_key` | Groq API key 不能用，請到設定檢查。 |
| `rate_limited` | Groq 的用量到上限了（免費方案一天約 8 小時音檔），請明天再試。 |
| `audio_unavailable` | 抓不到音檔（主機可能刪掉了）。 |
| `unsupported_audio` | 這個音檔格式太大，目前只能切 MP3。 |
| `too_long` | 逐字稿太長，放不進這篇文章。 |
| `error` | 產生逐字稿失敗，請再試一次。 |

費用（一集 70 分鐘）：Groq whisper-large-v3 約 US$0.13；Claude Sonnet 整理約 2 萬 token 進、2 萬 token 出，約 US$0.35。合計約 US$0.5（turbo＋Haiku 約 US$0.1）。按鈕旁顯示估計。

## 閱讀頁

- 文章有 `audioUrl`：頂端固定的播放器（沿用 `.article-video-dock` 的位置，矮很多）：瀏覽器原生的 audio 控制列加上 1×／1.25×／1.5×／2× 速度。`preload="none"`，按播放才開始抓音檔（效能、不浪費流量）。開著有音檔的文章時，頁面的 referrer policy 改成 `origin`（`ArticleAudio` 加 `<meta name="referrer">`，audio 元素沒有自己的 `referrerPolicy`），離開時改回 `same-origin`：RSS.com 的 CDN 會擋不帶 Referer 的瀏覽器（403）。音檔主機只看得到網站網域，看不到文章路徑（2026-11-04）。
- `ArticleVideo` 和新的 `ArticleAudio` 都實作同一個 `MediaControl { seek(seconds) }` 與 `onTime`，`ArticleView` 裡的逐字稿跟隨邏輯不分影片或音檔。音檔的時間來自 `timeupdate`，跳播直接設 `currentTime`。
- 「產生逐字稿」按鈕：在「翻譯」旁邊（手機在 ⋯ 裡），只有 `audioUrl` 存在、內文還沒有逐字稿時出現。按了顯示進度（「下載音檔中」「轉文字 2/4」「整理中 1/3」），完成後重新載入文章。沒設 Groq key：按鈕照顯示，按了說「請先到設定填 Groq API key」並連到設定頁。
- 翻譯後的中文版：逐字稿的時間照樣可以點、跟著播（`transcriptLines` 照樣找得到 `Transcript` 標題與粗體時間）。

## 隱私與安全

- 文章、收件匣、設定本來就只有擁有者；新 API 一樣對訪客回同一個 401。
- Groq key 不回傳、不寫 log、不同步；送到 Groq 的只有公開的 podcast 音檔。
- 音檔下載走 `safe-fetch` 的 IP 檢查（擋本機、私有網段、metadata），有大小與時間上限，切段在 worker thread，不卡伺服器（訪客不受影響）。
- 播放器在瀏覽器直接載入 podcast 主機的音檔：網站 CSP 不限制 media，不用改。
- 測試與 e2e 用假的 Groq（`ANTHROPIC_BASE_URL` 一樣的做法：`GROQ_BASE_URL`，只在非 production 讀），**永遠不會打到 Groq**。

## 不做（這次）

- 貼單集網址（Apple Podcasts、Spotify、rss.com）來存。
- 在伺服器或 Notion 存音檔。
- 重新產生逐字稿（要重轉就先在編輯器刪掉 `## Transcript` 那段）。
- 收件匣裡直接播放。
- Chrome 擴充功能剪 podcast 頁面。

## 2026-11-17：也能用 OpenAI Whisper

Paul 的要求。設定頁的語音模型多了 OpenAI 的 `whisper-1`（依供應商分組），用 AI 區塊已經設的 OpenAI key（一家一把，不另存）。Groq 與 OpenAI 是同一套 `/audio/transcriptions` API，下載、切段（每段 ≤ 20MB，OpenAI 上限 25MB）、整理段落都不變，只依選的模型送到不同的地方。OpenAI 帳戶沒額度（`insufficient_quota`）直接失敗、不在背景等。沒選 `gpt-4o-transcribe`：它不回傳帶時間的段落，逐字稿的時間就沒了。
