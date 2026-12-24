# 類別圖：實作計畫

設計：[2026-11-26-class-diagram-design.md](../specs/2026-11-26-class-diagram-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **類別圖的資料**（`shared/src/class-diagram.ts`，`shared/test/class-diagram.test.ts`）：
   - `classNodeData`、`classLinkData`、`classChartData`、`build*`。
   - `classParts`／`classText`：名稱、成員、說明一行一行接起來；名稱與成員跳脫。
   - `classDiagramOf`：一端不在的關係不畫；連到自己只限組合、聚合、關聯、相依；每個類別的關係照 `order`。
   - `SPACE_KINDS` 加 `classes`；`fitsKind` 收 `type: "class"`。
2. **成員**（`shared/src/class-members.ts`，`shared/test/class-members.test.ts`）：`readMember` 認得兩種寫法、方法、static、abstract、可見性。
3. **操作**（`shared/src/class-ops.ts`，`shared/test/class-ops.test.ts`）：`addClass`、`addSubclass`（繼承；介面是實作；enum 沒有）、`connectClasses`（連到自己）、`removeClassItems`（類別與接著它的關係）、`reverseRelations`、`setClassParts`、`setClassKind`、`setClassColor`、`setRelation`（種類；連到自己的不能是繼承、實作）、`setRelationEnds`、`setRelationLabel`、`setClassDirection`、`pasteClasses`（名稱一樣的接到已有的類別）、`invertClass`。
4. **Mermaid**（`shared/src/class-mermaid.ts`，`shared/test/class-mermaid.test.ts`）：
   - `classMermaid`：寫出（名稱是不是合法的 Mermaid 名稱、`["名稱"]`、`$`、`*`、`note for`、方向）。
   - `parseClassPaste`：`class` 的幾種寫法、成員、`<<…>>`、十二種箭頭、多重性、中間的字、`note for`、略過的行、看不懂的行、一般的多行文字、上限。
   - 寫出再讀回來要一樣。
5. **伺服器**（`server/test/domain/class-diagram.test.ts`、`server/test/http-class-diagrams.test.ts`）：
   - `fitsBoard`、`checkClassSave`（和流程圖共用 `chart` 的規則）、驗證。
   - 建立時放好 `chart`。
   - 錯放的 409／400；AI 生成與 CLI 回 `wrong_board_kind`；connector 的寫入工具拒絕。
   - `[[` 候選列類別、不列關係。
   - 搜尋得到名稱、成員、說明、關係中間的字。
   - 匯出的 `.md`（`domain/export.ts`）、`describeElement`。
6. **排版**（`web/src/classdiagram/layout.ts`，`web/test/class-layout.test.ts`）：
   - 層：父類別、介面、整體在上；只有關聯的在關聯對象那一層；繞成圈。
   - 同一層的順序（barycenter）、關聯並排、跨層的虛擬點。
   - 線：往上的線、繼承合線、同一層的線、連到自己、字的位置。
   - 隨機的圖類別不重疊、線從類別的邊出發、到類別的邊；左到右。
   - 500 個元素的時間；方向鍵的 `neighbour`。
7. **編輯器**（`web/src/classdiagram/`：`ClassDiagramPage.tsx`、`ClassDiagramView.tsx`、`ClassBox.tsx`、`ClassEditor.tsx`、`RelationEditor.tsx`、`class-doc.ts`）：
   - 桌機、手機、訪客的操作；連到的模式；兩個小框；剪貼簿；面板的 `panel`；無障礙。
   - 單元測試在 `web/test/classdiagram-page.test.tsx`：`Tab`、新類別沒打字就拿掉、刪除、連到自己、貼上、面板的 control。
8. **接上其他地方**：
   - `board-load.ts`、`SpaceRoute.tsx`、`SpacePanel.tsx`。
   - `NewSpaceDialog`、`BoardArt`、`BoardCardView`。
   - 搜尋結果的種類名稱；`mcp/write-tools.ts` 的 `BOARD_TOOLS`。
   - 對應的測試更新。
9. **e2e**：新的 `classdiagram` 情境，加上 `space-panel`、`privacy`、`perf`、`export`、`connector`。清單先給 Paul 確認。
10. **文件**：`CLAUDE.md`（白板的類型一段加上類別圖）、`AGENTS.md`、白板類型的設計（Task 6 完成，Task 列表改成九個）。
11. 跑全部測試（含全部 e2e）、獨立 review、PR、合併。
