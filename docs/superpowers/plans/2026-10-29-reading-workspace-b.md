# 閱讀思考工作區 PR B 實作計畫：貼網址存文章

設計：[2026-10-29-reading-workspace-design.md](../specs/2026-10-29-reading-workspace-design.md)「PR B：貼網址存文章」

每個 task 先寫會失敗的測試、看它失敗、再實作。

## Task 1：位址檢查
- `server/src/infrastructure/web/address.ts`：`isPublicAddress(ip)`（IPv4、IPv6、IPv4-mapped）。
- 測試：`test/web-address.test.ts`。

## Task 2：安全抓網頁
- `server/src/infrastructure/web/safe-fetch.ts`：`fetchPage(url, opts)`，`node:http(s)` 加自訂 `lookup`、手動轉址（≤5）、逾時、大小上限、解壓、字元集。
- 測試：`test/web-fetch.test.ts`，用本機 http server（`allowPrivate`）測轉址、大小、型別、逾時、解壓、Big5；不放行時本機被擋。

## Task 3：擷取正文
- 加依賴 `@mozilla/readability`、`linkedom`、`turndown`、`turndown-plugin-gfm`。
- `server/src/infrastructure/web/extract.ts`：`extractArticle(html, url)` → `{ title, markdown, byline?, siteName? }`。
- 測試：`test/web-extract.test.ts`（標題、相對網址、表格、跳脫 `[[`／`{{`、沒有正文）。

## Task 4：use case 與 HTTP
- `application/page-reader.ts`（介面、`ImportError`）、`ReadingService.importArticle`、`ArticleRepository.findBySourceUrl`。
- `POST /api/articles/import`、`config.importAllowPrivate`。
- 測試：`reading-service` 加案例（重複、資料夾不存在、錯誤）、`http-reading` 加案例（訪客 401、狀態碼）。

## Task 5：網頁
- `api.importArticle`、`ImportDialog`、目錄工具列「＋ 網址」。
- 測試：`reader.test.tsx` 加案例。

## Task 6：CLI、e2e、文件
- `think article save`，`cli-reading.test.ts`。
- e2e `reader` 情境加匯入（harness 設 `IMPORT_ALLOW_PRIVATE=true`，由測試伺服器提供網頁）。
- `docs/cli.md`、`skills/think-space/SKILL.md`、`CLAUDE.md`、`AGENTS.md`、`docs/backlog.md`。
