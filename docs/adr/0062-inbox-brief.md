# 0062. 收件匣文章的 AI 簡介與逐段大意

- 狀態：採用
- 日期：2026-12-03
- 相關：設計文件 [2026-12-03-inbox-ai-brief-design.md](../superpowers/specs/2026-12-03-inbox-ai-brief-design.md)（[#292](https://github.com/easylive1989/think-space/pull/292)，2026-12-03）；設計文件 [2026-12-09-brief-sections-design.md](../superpowers/specs/2026-12-09-brief-sections-design.md)（[#311](https://github.com/easylive1989/think-space/pull/311)，2026-12-09）

## 背景

決定要不要讀一篇之前先看 AI 寫的簡介與每段大意。

## 決定與做法

**AI 簡介（2026-12-03，開發者的要求：收件匣的文章按「AI 簡介」由 AI 寫簡介，prompt 在設定裡改）：**
- 只在收件匣裡讀（`/inbox/read/<id>`）的工具列有「✨ AI 簡介」（手機在底部那一列；收件匣清單沒有按鈕、不顯示簡介，開發者的要求）。簡介畫在標題與中繼資料下、影片與內文上（`ArticleView` 的 `lead`，`reader/ArticleBrief.tsx` 的 `ArticleBrief`：淡紫的框「AI 簡介 · 模型 · 時間」、複製、重新產生；寫作中邊寫邊出現與「停止」；podcast 沒有逐字稿時說只根據節目說明；文章之後改過時說可以重新產生）。
- 存成文章的「摘要」（`articles.summary`）加上 `articles.brief`（JSON `{ model, at, notesOnly? }`，schema v55）：**不是編輯**，`version`、`updatedAt`、收件匣的 30 天不變；擁有者自己改摘要時拿掉 `brief`（`setArticlePublication`）。放到文件後跟著走（開發者選的）：文件閱讀頁標題下是灰色的摘要（`ArticleSummary`，「摘要 · AI 簡介，12/3」；也畫手寫的摘要），文章卡的灰字也是它；文件沒有 AI 簡介（409 `not_in_inbox`）。
- 伺服器：`application/brief-service.ts`（照翻譯：背景、一篇一個、一個帳號同時 3 篇，寫到哪只在記憶體，失敗留 10 分鐘，停止什麼都不存）、`domain/brief.ts`（固定的 `BRIEF_SYSTEM`：文章只是資料、純文字與「- 」清單、最多 1,000 字；`<instructions>` 是擁有者的 prompt、`<article>` 是標題、來源與內文，標籤從內容拿掉；超過 6 萬字只送頭尾），`claude-brief.ts`、`chat.ts` 的 `chatBriefWriter`；`http/brief-routes.ts`：`POST`／`GET /api/articles/<id>/brief`、`POST …/brief/cancel`（只有擁有者，訪客同一個 401，只讀 token 403；試用版沒有掛，404）。
- 設定 › AI 的「AI 簡介」：自己一組模型（預設 Claude Haiku 5.5、low；`meta` 的 `brief.*`）與 prompt（`brief.prompt`，等於預設不存；最多 4,000 字、空的 400 `invalid_prompt`；離開或停 1.2 秒就存、「恢復預設」、「實際送給 AI 的是什麼」），`GET`／`PUT /api/settings/brief`。key 照舊只在瀏覽器，隨開始的請求送（`keysForChoice`）。
- 假的 AI：系統提示以 `You write a short brief` 開頭時照 `fakeBriefAnswer` 回（prompt 第一行、標題、來源），內文有 `簡介慢慢寫` 一塊一塊慢慢回、`簡介先拒絕` 第一次拒絕。e2e：`npm run e2e -w web -- inbox-brief`，隱私在 `privacy`、`trial`。設計見 [docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md](../superpowers/specs/2026-12-03-inbox-ai-brief-design.md)。
- 逐段大意（2026-12-09，開發者的要求：簡介之外也寫每一段的大意）：同一個「AI 簡介」一起寫（不到 1,500 字或 4 個區塊的不寫，`shared/src/brief-sections.ts` 的 `wantsGists`）。文章切成區塊編號送去（`gistBlocks`），AI 回每一段的 `編號、小標、大意`（`domain/brief-sections.ts` 的 `sectionsSystem`、`readSections`：Claude 用 structured output 照 `SECTIONS_SCHEMA` 回 JSON，GPT 一行一段 `編號 | 小標 | 大意`；語言跟著簡介的 prompt；每 4 萬字一份、最多同時 3 份；2026-12-11 起有自己的 token 預算 `GIST_MAX_TOKENS` 64k（長的逐字稿 Haiku 想很久，16k 會被思考用光、沒有答案），停在 `max_tokens` 的回答不讀、算失敗；失敗的原因與讀不懂的回答開頭寫進伺服器的 log；2026-12-17 起 JSON 每段也帶 `time`（那塊開頭的時間），編號對不上（例如把 31:12 填成 3112，或從 1 重數）時改用時間找那一塊（`readSections`），逐字稿每 15 分鐘、其他每 6,000 字至少要一段（`fewestParts`），少於這個數就再問一次、留段數多的那份，丟掉的段落（AI 給的編號、時間與原因，不含內容）寫進 log），存在 `articles.brief_sections`（schema v58，`ArticleRecord.briefSections`；每段的 `anchor` 是開頭的字，畫的時候用 `placeGists` 找回位置，找不到的不顯示；不是編輯）。畫面（`reader/ArticleGists.tsx`）：`.reader-main` 寬 ≥ 980px 時在文章左邊的欄、對齊那段開頭、sticky 跟著讀到的那段（`aria-current`），窄的時候是插在每段前面的條（`.gist-slot`，不算畫線的字）；逐字稿寫時間範圍，簡介框與文件的摘要有「逐段大意 · N 段」清單與開關（這台裝置的 localStorage `think.reader.gists`）。設定 › AI 的「同時寫逐段大意」（`meta` 的 `brief.sections`，預設開）。簡介成功、大意失敗時存簡介，「再試一次」打 `POST …/brief?sections=1` 只重寫大意（太短 409 `too_short`）。放到文件後跟著文章。假的 AI：系統提示以 `You split one article into parts` 開頭時每 4 個區塊一段，內文有 `大意先拒絕` 第一次拒絕、有 `大意用時間編號` 時 JSON 的編號寫成時間。e2e：`npm run e2e -w web -- inbox-brief`，隱私在 `privacy`。設計見 [docs/superpowers/specs/2026-12-09-brief-sections-design.md](../superpowers/specs/2026-12-09-brief-sections-design.md)。
