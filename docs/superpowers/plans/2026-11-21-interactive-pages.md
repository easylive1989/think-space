# 互動頁：實作計畫

設計見 [../specs/2026-11-21-interactive-pages-design.md](../specs/2026-11-21-interactive-pages-design.md)。每個 task 先寫會失敗的測試、看它失敗，再實作。

## Task 1：伺服器端

1. `server/src/domain/html-page.ts`：`HTML_PAGE_MAX_BYTES`、`htmlPageTitle(data, given)`、`checkHtmlPage(data)`（`too_large`、`not_html`）。測試 `test/domain/html-page.test.ts`。
2. schema v44 `html_pages` 與 `file_backups` 的 trigger（kind `page`）。
3. `application/html-page-service.ts`（`upload`、`get`、`isPublic`、`fileSize`、`readFile`），`infrastructure/sqlite/html-page-store.ts`（`isPublic`：公開白板的 `page` 元素、公開文章的內文），`infrastructure/files/html-page-files.ts`。
4. `shared/src/csp.ts` 的 `HTML_PAGE_CSP`；`http/html-page-routes.ts`（`POST /`、`GET /:id`、`GET /:id/info`），掛在 `/api/pages`。
5. 備份：`domain/backup.ts` 的 `fileObjectKeys`、`backup-store`、`local-files`、`r2-file-recovery`、`workspace.ts` 的 `recoverPageFile` 與用量。
6. 匯出：`互動頁/<名稱>.html`、文章的連結、`data.json`。
7. 單元測試：http 的上傳、header、訪客 404、公開規則。

## Task 2：白板上的互動頁卡

1. `shared`：`ElementKind` 加 `page`、`fitsKind`、`buildPageCard`、`pageCardContent`、`describeElement`。
2. `server/src/domain/page-card.ts`：存檔時蓋內容；`CanvasService.save` 接上；封面的公開規則（`file-store.ts`）。
3. `web/src/canvas/PageCardView.tsx`，畫布的 embeddable 渲染接上；`export-canvas.ts`。
4. e2e `pages`（案例 1–3、7），`perf`（10 張），`privacy`。

## Task 3：CLI 與 MCP

1. CLI：`think page upload`、`think apply` 的 `page`、文章裡本機 `.html` 先上傳。
2. MCP：`upload_page`、`add_to_space` 的 `page`、`read_space`。
3. e2e：`cli`、`connector`。

## Task 4：文章裡的互動頁

1. `cards/markdown.ts`：`isPageSrc`，閱讀與編輯器畫成 sandbox 的 iframe，sanitize 只放行這種。
2. e2e `pages` 案例 5，`privacy`（公開文章），`export`。

## Task 5：skill 說明與文件

1. `skills/think-space-figures/SKILL.md`。
2. `CLAUDE.md`、`docs/cli.md`、`docs/connector.md`、`docs/backlog.md`（擋不到的自我導覽）。

最後：所有單元測試、typecheck、全部 e2e，請 Fable 審整個分支，開 PR。
