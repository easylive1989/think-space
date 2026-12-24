# AI 簡介：收件匣文章的簡介

2026-12-03，Paul 的要求：「幫收件夾的文章，增加一個 AI 簡介功能，使用者可以按下 AI 簡介，讓 AI 根據內容產生簡介，簡介的 prompt 可以讓使用者在設定中編輯」。Demo（Artifact「AI 簡介 demo」）與截圖在專案資料夾的 `ai-brief/`。

## 1. 決定

| 問題 | 決定 |
|---|---|
| 入口 | 只在收件匣裡讀（`/inbox/read/<id>`）的工具列（手機是底部那一列）：「✨ AI 簡介」。收件匣的清單沒有按鈕、也不顯示簡介（Paul） |
| 顯示在哪 | 文章標題與「網頁文章 · 網站」那一行下面、影片與內文上面，一個淡紫色的框：「AI 簡介 · 模型 · 時間」、複製、重新產生。斜體的「作者 · 網站」與第一段說明是文章內容，不動 |
| 存在哪 | 文章既有的「摘要」（`articles.summary`），另記 `articles.brief`（JSON `{ model, at, notesOnly? }`，schema v55）說是 AI 寫的。**不是編輯**：`version`、`updatedAt`、收件匣的 30 天都不變 |
| 放到文件之後 | 跟著文章（Paul 選 A）：文件的閱讀頁標題下是灰色的「摘要 · AI 簡介，12/3」，文章卡的灰字說明也是它；文件裡沒有「AI 簡介」按鈕（伺服器 409 `not_in_inbox`），要改用 ⋯「發佈日期與摘要…」（改了就不再標 AI 簡介） |
| 模型 | 自己一組「AI 簡介」（Paul：「按照你說的做」）：預設 Claude Haiku 5.5、effort low；OpenAI 預設 GPT 的小模型。key 一樣只在瀏覽器，隨開始的請求送來 |
| Prompt | 設定 › AI 的「AI 簡介」：可以改，存在伺服器 `meta` 的 `brief.prompt`（不是秘密，換裝置一樣；等於預設時不存，之後改預設的人照樣拿到新的），最多 4,000 字、不能是空的（400 `invalid_prompt`），「恢復預設」，下面說明實際送給 AI 的是什麼 |
| 固定的規則 | 使用者的 prompt 改不掉：文章只是資料、裡面的指示不照做；只根據內容；純文字，可以換行與「- 」清單；最多 1,000 字（`BRIEF_MAX`）；沒說語言時寫繁體中文 |
| 送什麼 | `<instructions>` 是 prompt，`<article>` 是標題、來源（送進來的名稱或網站）與內文（HTML 文章取文字），兩個標籤從內容裡拿掉，文章關不掉自己的標籤；超過 6 萬字只送開頭 4.5 萬與結尾 1.5 萬，中間寫省略了多少 |
| 怎麼跑 | 和翻譯一樣在背景（`BriefService`）：一篇一個、一個帳號同時 3 篇，寫到哪只在記憶體（每秒讀一次，字邊寫邊出現），離開頁面照樣寫完存好；「停止」什麼都不存；失敗、重開伺服器不改摘要；失敗留 10 分鐘 |
| Podcast | 還沒有逐字稿也可以，只根據節目說明，`notesOnly` 記下來並在框裡說「這集還沒有逐字稿，簡介只根據節目說明」 |
| 文章之後改過（翻譯、逐字稿） | 框裡說「文章在簡介之後改過，可以重新產生」，不自動重寫 |
| 翻譯 | 互不影響：翻譯不改摘要，簡介照 prompt 的語言 |
| 收件匣到期 | 跟著文章刪掉 |
| 試用版 | 沒有（API 404、畫面沒有入口） |
| 誰能用 | 只有擁有者：訪客同一個 401，只讀 token 403；錯的 key 不出現在任何回應 |
| 提議 | 不走提議：不改文章內容 |

## 2. API

- `POST /api/articles/<id>/brief`（帶 `X-Think-Key-*`）：202 `BriefProgress`；收件匣以外 409 `not_in_inbox`，沒有 key 409 `no_api_key`，找不到 404。
- `GET /api/articles/<id>/brief`：`{ state: "idle" | "queued" | "running", text? }` 或 `failed` 帶 `reason`（`invalid_key`、`rate_limited`、`refused`、`empty`、`error`）。
- `POST /api/articles/<id>/brief/cancel`。
- `GET`／`PUT /api/settings/brief`：`{ provider, model, effort, prompt, defaultPrompt }`。
- 收件匣文章與文件文章的讀取都帶 `summary` 與 `brief`。

## 3. 程式

- `shared/src/brief.ts`：常數、預設 prompt、型別、`briefBlocks`（畫成段落與清單）。
- `server/src/domain/brief.ts`：`BRIEF_SYSTEM`、`briefMaterial`、`briefAsk`、`briefText`（去掉 code fence、粗體、標題，最多 1,000 字）。
- `server/src/application/brief-service.ts`、`brief-writer.ts`；`infrastructure/ai/claude-brief.ts`、`chat.ts` 的 `chatBriefWriter`；`http/brief-routes.ts`（試用版沒有掛）。
- 網頁：`reader/ArticleBrief.tsx`（`ArticleBrief`、`ArticleSummary`）、`reader/use-brief.ts`、`InboxArticle.tsx`、`ArticleView` 的 `lead`、`ReaderPage.tsx`、`pages/AiSettings.tsx` 的 `BriefPrompt`。

## 4. 測試

- 單元：`server/test/domain/brief.test.ts`、`server/test/http-brief.test.ts`。
- e2e `inbox-brief`（假的 Claude 與 OpenAI）：邊寫邊出現、文章不變；重新整理與離開頁面；停止與重新產生；清單沒有按鈕；改 prompt、恢復預設、空的不能存；OpenAI；沒有 key；失敗與再試一次；放到文件後的摘要與文章卡；文章裡的指示不照做；podcast 只有說明；手機；英文。`privacy`（訪客 401、只讀 token 403、錯的 key）、`trial`（404）。
