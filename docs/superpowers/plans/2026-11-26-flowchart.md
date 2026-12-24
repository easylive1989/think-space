# 流程圖：實作計畫

設計：[2026-11-26-flowchart-design.md](../specs/2026-11-26-flowchart-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **把心智圖共用的部分抽到 `web/src/diagram/`**：`element-doc.ts`、`remote.ts`、`use-board-sync.ts`、`use-viewport.ts`、`NodeEditor.tsx`／`node-doc.ts`。
   - 先為 `element-doc` 與 `remote` 寫泛型的測試（從 `mind-doc.test.ts` 改）。
   - 心智圖改用這些模組後，原本的單元測試與 `mindmap` e2e 不改、照舊要過。
2. **流程圖的資料**（`shared/src/flow-chart.ts`，`shared/test/flow-chart.test.ts`）：
   - `flowNodeData`、`flowLinkData`、`flowChartData`、`build*`。
   - `flowChartOf`：一端不在、自己連自己的線不算；往外與往內的線照 `order`。
   - `SPACE_KINDS` 加 `flowchart`，`ELEMENT_KINDS` 加 `link`、`chart`，`fitsKind`。
3. **操作**（`shared/src/flow-ops.ts`，`shared/test/flow-ops.test.ts`）：`addNext`（接在後面、插在中間、判斷的分支與「是／否」）、`connect`、`removeItems`（接起來的規則、連續的幾步）、`reverse`、`setText`、`setLabel`、`setShape`、`setColor`、`setDirection`、`pasteFlow`、`invert`。
4. **Mermaid**（`shared/src/flow-mermaid.ts`，`shared/test/flow-mermaid.test.ts`）：
   - `flowMermaid`：寫出，含跳脫與方向。
   - `parseFlowPaste`：讀 Mermaid 的每種節點與線的寫法、串接、`&`、略過的行、看不懂的行、一般的多行文字、上限。
   - 寫出再讀回來要一樣。
5. **伺服器**（`server/test/domain/flow-chart.test.ts`、`server/test/http-flow-charts.test.ts`）：
   - `fitsBoard`、`checkFlowSave`、驗證。
   - 建立時放好 `chart` 與「開始」。
   - 錯放的 409／400。
   - `[[` 候選不列連線。
   - 搜尋得到連線的字。
   - 匯出的 `.md`（`domain/export.ts`）。
   - `describeElement`。
6. **排版**（`web/src/flowchart/layout.ts`，`web/test/flow-layout.test.ts`）：
   - 一條直線；判斷的分支在右；合流從旁邊進；迴圈。
   - 分塊；左到右；線上的字留出空間。
   - 隨機的圖節點不重疊、線從起點的邊出發、到終點的邊。
   - 500 個元素的時間。
   - 另外測 `shapeBox`、方向鍵的 `neighbour`。
7. **編輯器**（`web/src/flowchart/FlowChartPage.tsx`、`FlowChartView.tsx`）：
   - 桌機、手機、訪客的操作；連到的模式；線上的字的輸入框。
   - 剪貼簿；面板的 `panel`；無障礙。
   - 單元測試在 `web/test/flowchart-page.test.tsx`：`Tab`、刪除、連到、貼上、面板的 control。
8. **接上其他地方**：
   - `board-load.ts`、`SpaceRoute.tsx`、`SpacePanel.tsx`。
   - `NewSpaceDialog`、`BoardArt`、`BoardCardView`。
   - 搜尋結果的種類名稱。
   - 對應的測試更新。
9. **e2e**：新的 `flowchart` 情境，加上 `space-panel`、`privacy`、`perf`、`export`、`connector`。清單先給 Paul 確認。
10. **文件**：`CLAUDE.md`（白板的類型一段加上流程圖）、白板類型的設計（Task 4 完成，Task 列表改成七個）。
11. 跑全部測試（含全部 e2e）、獨立 review、PR、合併。
