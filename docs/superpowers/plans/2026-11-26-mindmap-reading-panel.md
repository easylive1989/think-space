# 閱讀時的白板面板打開心智圖：實作計畫

設計：[2026-11-26-mindmap-reading-panel-design.md](../specs/2026-11-26-mindmap-reading-panel-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **讀白板共用**：`SpaceRoute.tsx` 的讀取抽成 `pages/board-load.ts` 的 `useBoardLoad`（`web/test/board-load.test.tsx`：讀到的類型記進 `board-kinds.ts`、404 是 `notfound`、其他錯誤、換 id 重讀）；`SpaceRoute` 改用它，`SpaceCanvas` 只收讀好的 `data`。
2. **面板的路與清單**（`web/test/space-panel-state.test.ts`）：`panelRoute` 心智圖在面板裡開；`orderForPicker` 列出所有類型。
3. **型別搬家**：`space-panel/board-panel.ts` 的 `BoardPanel`、`PanelBoardControl`（`placeHighlight` 可以沒有）；`sendToPanel` 沒有 `placeHighlight` 時回 `null`（`web/test/space-panel-hook.test.tsx`）。
4. **面板依類型開**（`web/test/space-panel.test.tsx`）：先讀元素再 lazy 載入自由白板或心智圖、找不到、以後的類型、清單與選單的「心智圖」（`Menu` 的 `hint`）、新增白板能選類型。
5. **心智圖的 `panel`**：`in-panel`、沒有 ← 與同步燈、不搶導覽列的搜尋、`go` 經過 `panel.go`、`panel.focus` 當一開始選的節點（不碰網址）、`control`、資訊面板 `stacked`、兩排的標題列與工具列、提示的位置、AI 生成在窄的面板是底部抽屜（量外框的寬度）。
6. **e2e**：`space-panel` 加 Paul 確認過的案例（心智圖在面板裡開、不下載 Excalidraw、編輯存檔、送到白板跳對話框、提及與搜尋在面板裡開、新增心智圖、AI 生成）。
7. **文件**：`CLAUDE.md`（白板面板、心智圖一段）、白板類型的設計（Task 3 完成）。
8. 全部測試（含全部 e2e）、獨立 review、PR、合併。
