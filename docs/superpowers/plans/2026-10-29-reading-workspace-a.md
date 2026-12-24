# 閱讀思考工作區 PR A 實作計畫：目錄、文章、閱讀器

設計：[2026-10-29-reading-workspace-design.md](../specs/2026-10-29-reading-workspace-design.md)

每個 task 先寫會失敗的測試、看它失敗、再實作。

## Task 1：共用型別
- `shared/src/model.ts`：`FolderRecord`、`ArticleRecord`、`ArticleListItem`（不含 body）、`ArticleSaveResult`。
- `shared/src/links.ts`：`TargetKind` 加 `"article"`；`ElementSummary` ok 型別分成 `SpaceTargetSummary`（原本的）與 `ArticleSummary`（`kind: "article"`、`folderPath`）。
- `shared/src/search.ts`：`ArticleHit`、`SearchResult.articles`。

## Task 2：領域層
- `domain/folder.ts`：`newFolder`、`renameFolder`、`moveFolder`（擋循環）、`folderPath`。
- `domain/article.ts`：`newArticle`、`editArticle`（版本檢查）、`articleTitle`。
- `domain/errors.ts`：`folder_not_found`、`folder_cycle`、`folder_not_empty`、`article_not_found`。
- `domain/repositories.ts`：`FolderRepository`、`ArticleRepository`。
- 測試：`test/domain/folder.test.ts`、`test/domain/article.test.ts`。

## Task 3：SQLite
- migration v13：`folders`、`articles`。
- `infrastructure/sqlite/folder-repository.ts`、`article-repository.ts`：寫入排進 outbox（`folder`、`article`），文章同時寫提及連結與搜尋索引（文字＝標題＋內文）。
- outbox／sync-store 的 `EntityType` 加 `folder`、`article`。

## Task 4：ReadingService
- `application/reading-service.ts`，組裝進 `services.ts`。
- 測試：`test/application/reading-service.test.ts`（建立、改名、移動、循環、非空不能刪、文章版本衝突、刪除）。

## Task 5：提及、關聯與搜尋
- `relations.ts`：`target` 認得文章（訪客 → `private`），`mentioning` 也算文章，`searchTargets` 加文章，`articleRelations`。
- `search/search.ts`：擁有者才查文章。
- 測試：`relations.test.ts`、`search.test.ts` 加案例。

## Task 6：HTTP
- `http/folder-routes.ts`、`http/article-routes.ts`、驗證 schema；rebuild 中唯讀。
- 測試：`test/http-reading.test.ts`，含訪客的 401 body 完全相同。

## Task 7：Notion
- `mapping.ts`：`FOLDER_SCHEMA`、`ARTICLE_SCHEMA`、`folderToProps`／`propsToFolder`、`articleToProps`／`propsToArticle`（大內文存附檔）。
- `schema.ts`：兩個新資料庫、`SCHEMA_VERSION` 6。
- `sync-worker.ts`：推 `folder`、`article`。
- `rebuild.ts`：phases `groups → folders → spaces → articles → elements`。
- `sync-store.ts`：`readFolder`、`readArticle`、`applyRemoteFolder`、`applyRemoteArticle`，`clearAllLocal` 也清。
- 測試：`notion-mapping`、`sync-worker`、`rebuild`、`notion-schema`。

## Task 8：前端
- `api/client.ts` 加資料夾、文章 API。
- `App.tsx` 加 `/read`、`/read/:articleId`（lazy）。`SiteHeader` 加「閱讀」。
- `reader/`：`ReaderPage`、`FolderTree`（含拖曳、選單）、`ArticleView`、`ArticleEditor`、`ArticleSidePanel`、`outline.ts`、`folder-tree.ts`（純函式：組樹、路徑、展開狀態）。
- 提及：`mention-view.ts`、`MentionMenu`、`RelationsPanel`、`SearchResults` 認得文章。
- 單元測試：`folder-tree.ts`、`outline.ts`、`mention-view`。

## Task 9：think CLI 與 skills
- `cli/src/api.ts`、`commands.ts`：`folders`、`folder …`、`articles`、`article …`；`search` 印出文章。
- `docs/cli.md`、`skills/think-space/SKILL.md`。

## Task 10：e2e 與文件
- `privacy` 情境加文章檢查；新 `reader` 情境（建資料夾、寫筆記、提及 space、反向連結、拖曳移動）。
- 跑 `perf`。
- 更新 `CLAUDE.md`、`AGENTS.md`、`docs/backlog.md`。
