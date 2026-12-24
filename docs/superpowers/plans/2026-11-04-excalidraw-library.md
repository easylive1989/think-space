# Space 的 Excalidraw 素材庫：實作計畫

設計：[2026-11-04-excalidraw-library-design.md](../specs/2026-11-04-excalidraw-library-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. shared：`LibraryRecord`（`items`、`version`、`updatedAt`）。
2. server domain：`domain/library.ts`（`isLibraryItems`、`saveLibrary`、`LIBRARY_MAX_BYTES`），`test/domain/library.test.ts`。
3. server 資料：schema v24 `excalidraw_library`；`LibraryRepository`（`get`、`save`，存檔排進 outbox `library`）；`LibraryService`（`get`、`save(items, base)`）。
4. server HTTP：`/api/library`（GET、PUT），`test/http-library.test.ts`（讀寫、409、400、413、訪客 401）。
5. Notion：`LIBRARY_SCHEMA`、`libraryToProps`、`propsToLibrary`、`ds.libraryDs`、`SCHEMA_VERSION` 14；sync worker 推 `library`；sync-store `readLibrary`、`applyRemoteLibrary`、`clearAllLocal` 清掉；rebuild 加 `library` 階段。
6. web：`api/client.ts` 的 `getLibrary`、`saveLibrary`；`canvas/library.ts` 的 `libraryAdapter`（單元測試）；`CanvasPage` 接 `useHandleLibrary` 與 `libraryReturnUrl`。
7. e2e：`scenarios/library.ts`；privacy 情境加 `/api/library`。
8. 文件：CLAUDE.md、AGENTS.md（如有需要）。
