# 白板的類型＋心智圖（Task 1）：實作計畫

設計：[docs/superpowers/specs/2026-11-26-board-types-design.md](../specs/2026-11-26-board-types-design.md)。每一步先寫會失敗的測試、看它失敗、再實作。

1. **shared**
   - `model.ts`：`SPACE_KINDS`（`mindmap`）、`SpaceKind`、`SpaceRecord.kind?`；`ELEMENT_KINDS`、`WRITABLE_ELEMENT_KINDS` 加 `node`；`SpaceTargetSummary.boardKind?`、`RecentItem` 的白板帶 `boardKind?`、搜尋的白板列帶 `kind?`。
   - `mind-map.ts`：`isMindNodeData`、`buildMindNode`、`mindTree`（孤兒與迴圈接到中心）、`mindOutline`、`parseOutline`、`mindMermaid`、`orderBetween`。
   - `elements.ts` 的 `fitsKind`：`node` 收 `type: "mind"`，但不算 Excalidraw 的型別（`isHeldType` 不收）。
   - `space-reading.ts`：`describeElement` 讀到 `node` 列出 `{ kind: "node", text, parent }`，不會壞。
2. **server**
   - schema v48：`spaces.kind`。`space-repository.ts` 讀寫 `kind`。
   - `domain/space.ts` 的 `newSpace(id, name, now, kind?)`、`changeSpace` 保留 `kind`；`SpaceService.create(name, kind?)`，心智圖在同一個 transaction 放中心主題。`createSpaceBody` 收 `kind`、`updateSpaceBody` 不收。
   - `domain/board-kind.ts` 的 `fitsBoard`、`domain/mind-map.ts` 的 `checkMindSave`；`CanvasService.save` 在 `planSave` 前檢查，不合丟 `DomainError("wrong_board_kind")`，route 回 409。
   - 往心智圖放卡片（`place`）、畫線卡（`HighlightService.place`）、AI 生成（`agent` 的白板）、connector 的 `add_to_space`、`update_card` 都是 `wrong_board_kind`。
   - `relations.ts` 的白板摘要帶 `boardKind`；`recent.ts`、`search.ts` 的白板帶 `kind`。
   - 匯出：心智圖寫 `白板/<名稱>.md`（`shared/src/mind-map.ts` 的 `mindMermaid`、`mindOutline`，提及照文章匯出的規則）。
3. **web：共通**
   - `canvas/save-queue.ts` 不綁 Excalidraw（給 `toInput`、`ready`、`label`），自由白板照舊。
   - `pages/space-load.ts`（先讀的資料交給頁面）、`pages/board-kinds.ts`（id → 類型）、`pages/SpaceRoute.tsx`（依類型畫自由白板或心智圖），`App.tsx` 換上。
   - `NewSpaceDialog` 選類型（試用版沒有）、`SpacesPage`、`RecentPage`、`BoardCardView`、搜尋結果標出類型；`board-thumb.ts` 的心智圖示意圖。
   - 白板面板與「送到白板」的白板清單只列自由白板。
4. **web：心智圖編輯器**（`web/src/mindmap/`，lazy）
   - `layout.ts`（排版，純函式）、`tree-ops.ts`（加、刪、搬、收合、貼上、復原的指令，純函式）、`MindMapPage.tsx`、`MindMapView.tsx`（畫、平移縮放、選取、拖曳）、`NodeEditor.tsx`（TipTap，lazy）、`remote.ts`（別人改過的換上來）、樣式在 `styles.css`（只用 token）。
5. **e2e**：新情境 `mindmap`；`privacy`、`perf`、`export`、`connector`、`trial` 加上 Paul 確認的案例。
6. **文件**：`CLAUDE.md`、`AGENTS.md`、`docs/backlog.md`。
7. 全部測試（含 e2e）過、獨立 review，開 PR、合併。
