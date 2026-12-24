# 0077. 拿掉流程圖與類別圖

- 狀態：採用
- 日期：2026-12-14
- 相關：取代 [0052 流程圖](0052-flowchart.md)、[0053 UML 類別圖](0053-class-diagram.md)，部分取代 [0051 白板的類型與心智圖](0051-board-types-mindmap.md)

## 背景

開發者要求刪掉流程圖（`flowchart`）與類別圖（`classes`）這兩種白板。白板的類型只留自由白板、心智圖與系統循環圖。拿掉前查過正式站，沒有這兩種白板。

## 決定與做法

- **類型：** `SPACE_KINDS` 只剩 `mindmap` 與 `loops`。新增白板的對話框、`POST /api/spaces`、connector 的 `create_space` 都不再接受 `flowchart`、`classes`（400 或參數錯誤）。
- **拿掉的程式：** 網頁的 `web/src/flowchart/`、`web/src/classdiagram/` 與它們的縮圖、圖示、介面文字和樣式；`shared/` 的 `flow-*.ts`、`class-*.ts`；伺服器的 `domain/flow-chart.ts`、`domain/class-diagram.ts`、`application/flow-editing.ts`、`class-editing.ts`、AI 生成的 `flow-agent.ts`、`class-agent.ts`、匯出的 `flowChartMarkdown`、`classDiagramMarkdown`，錯誤碼 `invalid_flow_chart`、`invalid_class_diagram`；connector 的 `add_to_flowchart`、`update_flowchart`、`add_to_classdiagram`、`update_classdiagram`。`PUT /api/spaces/:id/elements` 只收心智圖（`type: "mind"`）與系統循環圖（`type: "loop"`）的 `node`、`link`、`chart`。
- **系統循環圖還在用的留下來，換成中性的名字：** 便利貼的五色 `FLOW_COLORS`／`FlowColor` 改叫 `DIAGRAM_COLORS`／`DiagramColor`（`shared/src/diagram-color.ts`）；讀貼上的 Mermaid flowchart 的程式從 `flow-mermaid.ts` 搬到 `shared/src/mermaid-paste.ts` 的 `parseMermaidPaste`（只讀節點的字，不管圖形）；`unescapeLiteral` 搬到 `links.ts`；網頁的 `class-dock`、`class-box`、`flow-swatch`、`flow-connect-note` 改叫 `diagram-dock`、`diagram-box`、`diagram-swatch`、`diagram-connect-note`。`web/src/diagram/` 的共用程式都還有心智圖或系統循環圖在用，只拿掉了只給流程圖用的「方向」。
- **資料：** 不寫 migration、不刪資料（migration 只能往後加）。萬一資料庫裡還有 `kind` 是 `flowchart` 或 `classes` 的白板，讀出來的類型是空的，會當成一張空的自由白板打開；它原本的節點與連線留在 SQLite，沒有人讀寫。
- **測試：** 拿掉這兩種圖的單元測試與 e2e（`flowchart`、`classdiagram`、`agent-flowchart`、`agent-classdiagram`，以及 `connector`、`export`、`perf`、`privacy`、`space-panel`、`article-board` 裡的段落）。原本只在流程圖的 e2e 測的「面板裡換到另一張白板會重新載入」改在系統循環圖測（`space-panel` 的 26）；讀 Mermaid 的單元測試搬到 `shared/test/mermaid-paste.test.ts`。
