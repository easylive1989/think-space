# 實作計畫：CLI 與 Claude connector 用素材庫的元件

設計：[2026-11-19-library-items-cli-mcp-design.md](../specs/2026-11-19-library-items-cli-mcp-design.md)。每一步先寫會失敗的測試、看它失敗、再實作。

1. **shared `library-items.ts`**：`libraryItemsOf`（從素材庫的 `items` 拿出看得懂的素材）、`describeLibraryItem`、`findLibraryItem`、`libraryElements`（換 id、群組、綁定、容器、框、平移、拿掉刪除的、拒絕圖片與卡片、箭頭要接的元素）。測試：`shared/test/library-items.test.ts`。
2. **`SpaceDraft.addLibraryItem`** 與 `SpaceDraft.move(ids, dx, dy)`（自動排位置時整組移動）。測試加在 `shared/test/space-draft.test.ts`。
3. **`describeElement`** 的原生元素帶 `group`（最外層的群組）。
4. **connector**：`list_library`（`mcp/tools.ts`）、`add_to_space` 的 `library` 項目（`mcp/write-tools.ts`，含箭頭接素材、自動排位置整組移動）、server instructions。測試：`server/test/mcp*.test.ts`。
5. **CLI**：`api.library()`、`think library`、`apply` 的 library 操作。測試：`cli/test/`。
6. **e2e**：`connector` 情境 1–7、`cli` 情境 8（設計的「e2e 測試案例」）。
7. 文件：`docs/cli.md`、`docs/connector.md`、`CLAUDE.md`、`skills/` 裡 CLI 的說明。
8. 全部單元測試、typecheck、相關 e2e，獨立 reviewer 審整個分支，開 PR。
