# 文章編輯器的 AI：實作計畫

設計：[docs/superpowers/specs/2026-11-20-article-ai-writing-design.md](../specs/2026-11-20-article-ai-writing-design.md)

每個 Task 都照 TDD：先寫會失敗的測試、看它失敗、再實作。e2e 案例要 Paul 確認後才寫。GitHub Actions 目前不能用，所有測試（含 e2e）在本機跑完才合併。

## Task 1：選字後讓 AI 改

1. shared：`ArticleWriteRequest` 型別、`writer` 的 key 選擇（`keysForChoice`）、`WRITE_ERROR` 標記。
2. domain `article-writing.ts`：檢查請求（長度、mode、selection）、佔位符的串流切法（`streamRestore`：只送出不會被佔位符切斷的部分，結束時用 `restore` 的規則檢查）。單元測試。
3. application：`ArticleWriter` 介面、`ArticleWritingService.write`（文章存在、不是 HTML、`forRunning(keys)`、protect／restore、同帳號最多 2 個、錯誤遮 key）、`writer` 的 `AiChoiceService`（`meta` 的 `writer.*`）。單元測試用假的 writer。
4. infrastructure：`claude-writer.ts`（Anthropic SDK 串流）、`chat.ts` 的 `chatWriter`（OpenAI、Gemini）；`WRITE_SYSTEM`。用假的 fetch／fake API 測。
5. http：`POST /api/articles/<id>/ai/write`（串流、`⟦ERROR⟧`）、`GET`／`PUT /api/settings/writer`；組裝在 `services.ts`、`workspace.ts`。route 測試（401、404、409、400、串流）。
6. web：`api/client.ts` 的 `writeWithAi`（串流 reader、abort）、工具列「✨ AI」、`reader/ai/ArticleAiPanel.tsx`（lazy；改這段的快速指令、自訂指示、預覽、取代／重來／捨棄／停止、沒 key、錯誤）、插入位置跟著 mapping；設定頁「文章 AI 的模型」。單元測試。
7. e2e `article-ai`：案例 1、3、4、5、6、7、8，`ai-providers` 的 9（改寫部分），`privacy` 的 10，`trial` 的 11。fake Claude／OpenAI／Gemini 加上改寫的回答。
8. CLAUDE.md、`docs/backlog.md`（CLI 與 connector 沒做）。

## Task 2：在游標處讓 AI 寫

1. domain：`insert` 模式（文章裡標 `⟦CURSOR⟧`、長度）、新寫的提及查不到變純文字、顏色只收 `TEXT_COLORS`。單元測試。
2. service 與 prompt 加上 `insert`。
3. web：沒選字時的「在這裡寫」，把整篇序列化並標出游標；插入 markdown（用 `renderMarkdown` 轉成 TipTap 內容再插）。
4. e2e：案例 2，`ai-providers` 的 9（插入部分）。
5. CLAUDE.md。

## Task 3：生圖插入

1. 對官方文件確認型號、參數、回應格式；`shared/src/ai-providers.ts` 的 `IMAGE_MODELS`。
2. application：`ImageMaker` 介面、`ArticleImageService.make`（文章存在、不是 HTML、key、上限（`overQuota`、`reserveUpload`）、存成 `files`、同帳號最多 2 張、錯誤遮 key）、`image` 的設定（`meta` 的 `image.model`）。
3. infrastructure：`openai-image.ts`、`gemini-image.ts`（fetch）。假的 fetch 測。
4. http：`POST /api/articles/<id>/ai/image`、`GET`／`PUT /api/settings/image`。
5. web：面板的「生圖」分頁（描述、形狀、預覽圖、插入／重來／捨棄／停止、沒 key、空間已滿）、設定頁「生圖的模型」。
6. e2e：案例 12、13、14，`privacy` 的 15，`ai-providers` 的 16。fake OpenAI／Gemini 加上生圖。
7. CLAUDE.md、隱私權政策（描述會送到 OpenAI、Google）。

## Task 4：附加檔案給 AI

1. shared：`WriteAttachment`、`WRITE_MAX_ATTACHMENTS`、`WRITE_PDF_MAX_BYTES`、`WRITE_TEXT_FILE_MAX`、`WRITE_ATTACH_MAX_BYTES`；`ArticleWriteRequest` 多 `attachments`。
2. domain：`attachmentsAsk`（檔名清理、`</file` 跳脫、列出附件）。測試先寫。
3. application：`WriteAsk` 多 `images`、`pdfs`；`WRITE_SYSTEM` 加附件的規則；`ArticleWritingService` 把附件分給問題與內容區塊。
4. infrastructure：`claude-writer.ts` 的 `image`／`document` 區塊，`ChatCall` 的訊息多 `pdfs`（OpenAI `input_file`、Gemini `inlineData`）。
5. http：`articleWriteBody` 收 `attachments`（上限），body 上限 30 MB。
6. web：`reader/ai/attachments.ts`（讀、縮圖、檢查）、面板的 📎、貼上、拖進來、附件列與 chip。
7. e2e：案例 17–19 在 `article-ai`，20 在 `ai-providers`；假的 Claude、OpenAI、Gemini 回答收到的附件。
8. CLAUDE.md、隱私權政策（附件會送到 AI 供應商、不存）。

## 最後

- `npm run typecheck --workspaces --if-present`、`npm test`、`npm run e2e -w web`（全部）、`npm run e2e -w web -- perf`、部署腳本檢查。
- 請獨立的 reviewer 審整個分支。
- 問 Paul 後才合併到 `main`。
