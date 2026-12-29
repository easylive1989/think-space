# 0015. AI 翻譯文章（譯文取代原文）

- 狀態：採用
- 日期：2026-11-01
- 相關：設計文件 [2026-11-01-article-translation-design.md](../superpowers/specs/2026-11-01-article-translation-design.md)（[`b4b20a5e`](https://github.com/easylive1989/think-space/commit/b4b20a5e)，2026-11-01）

## 背景

外文文章要翻成繁體中文來讀；之後決定譯文直接取代原文、只翻收件匣裡的文章。

## 決定與做法

- AI 翻譯（2026-11-01；2026-11-17 依開發者的要求改成**譯文直接取代原文**）：翻好的繁體中文寫進文章本身（標題與內文，`editArticle`，`version` +1、改 `updatedAt`），**原文不保留**（要原文就重新剪輯或存一次那個網址）；沒有「原文／中文」切換、「刪除翻譯」、「原文已更新」、「由 … 翻譯」，翻過的文章畫面上不再有「翻譯」（2026-11-25，開發者的要求：收件匣的卡片與閱讀頁看 `translatedAt`，失敗的那次照舊有「再翻一次」；API 與 CLI 照樣收，翻的是現在的內容）。有音檔的收件匣文章（2026-11-30，開發者的要求）：還沒有逐字稿時收件匣的卡片與閱讀頁都沒有「翻譯」（「產生逐字稿」在上方工具列「翻譯」之後會出現的位置，滑過時說「有逐字稿之後才能翻譯」，2026-12-29 依開發者的要求從工具列下面移上去；產生逐字稿失敗時可以只翻說明），說明與逐字稿一起翻；翻過之後內容又變了（`updatedAt` 晚於 `translatedAt`，例如之後才補上逐字稿）就再有「翻譯」（`web/src/reader/translation-offer.ts`；卡片看 `InboxArticleInfo` 的 `transcript`、`updatedAt`）。e2e 在 `podcast`。`article_translations` 表（schema v18）留著不動、沒有人讀寫；schema v40 刪掉當時存著的譯文、保留原文（開發者選的），搜尋索引改回只有原文。`ArticleRecord` 沒有 `translation`，`read_article` 沒有 `translation` 參數。
  - 設定頁「AI」區塊的「翻譯的模型」：供應商與模型（預設 Claude Sonnet 5.5）、effort（預設 medium），key 是那家的、從瀏覽器隨開始翻譯的請求送來（見上方「AI 供應商」）。只有擁有者，訪客同一個 401。
  - `TranslationService`（`application/translation-service.ts`）在背景翻（`POST /api/articles/<id>/translate`，進度 `GET …/translation`，取消 `POST …/translate/cancel`），進度只在記憶體，翻完才整份寫入；失敗、取消或重開不動文章；翻譯時文章被改過（版本不是開始時的）就失敗（「翻譯時文章被改過了」），不蓋掉那次修改；譯文超過文章上限也失敗。送出前用 `domain/translation.ts` 的 `protect` 把程式碼、提及、圖片、網址、跳脫、變色記號、逐字稿時間、`## Transcript`、HTML 標籤換成佔位符 `⟦n⟧`，翻完 `restore` 檢查每個都剛好一次（不對重翻一次，再不對就把那段對半切開分別翻，切到不能再切才算失敗；超過輸出上限也是對半切）；長文照段落切成約 6000 字一段，一篇最多 3 段同時翻。use case 只認得 `application/translator.ts` 的 `Translator`（一家一個，依選的供應商挑）；Claude 是 `infrastructure/ai/claude-translator.ts`（`@anthropic-ai/sdk`，串流、adaptive thinking、Sonnet／Opus 開 refusal fallback），OpenAI 是 `chat.ts` 的 `chatTranslator`。測試與 e2e 用假的 Claude API（`web/e2e/fake-claude.ts`，e2e 由 `ANTHROPIC_BASE_URL` 指過去；`config.ts` 只在非 production 讀這個變數，正式環境設了會拒絕啟動，SDK 也不自己讀環境變數），**永遠不會打到 Anthropic**。
  - CLI 上傳別處翻好的：`PUT /api/articles/<id>/translation`（`{ title?, body, base, force? }`，一樣取代文章；`base` 不是目前的版本回 409 `conflict`，少了原文的提及回 409 `mentions_changed`，`--force` 硬傳；`think article translation set`）。`think article translate` 翻完印出文章。給其他 AI 的做法與翻譯規則在 `skills/think-space-translate`。
  - 只翻譯收件匣裡的文章（2026-11-24，取代 2026-11-11 的「只翻未分類」）：文件沒有「翻譯」，伺服器對文件的文章回 409 `not_in_inbox`；見上方「收件匣是唯一的待辦區」。
  - 閱讀頁：「翻譯」按鈕（手機在 ⋯ 的「翻譯成中文」），翻譯中顯示「翻譯中 N/M…翻好後中文會取代原文」與「取消」、不能再按翻譯，畫面照舊是原文，翻好重新讀文章；超過 3 萬字先 `confirm` 預估費用（不另外確認會取代原文，開發者選的）。原文上的畫線會變成「原文已改」（先不處理）。e2e 在 `translate`、`ai-providers`、`privacy`。
  - 設計見 [docs/superpowers/specs/2026-11-01-article-translation-design.md](../superpowers/specs/2026-11-01-article-translation-design.md)。
