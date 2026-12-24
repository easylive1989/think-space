# 系統循環圖：實作計畫

設計：[2026-11-26-loop-diagram-design.md](../specs/2026-11-26-loop-diagram-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **資料**（`shared/src/loop-diagram.ts`，`shared/test/loop-diagram.test.ts`）：
   - `loopNodeData`、`loopLinkData`、`loopChartData`、`build*`、`loopItemsOf`。
   - `loopDiagramOf`：一端不在、連到自己的不畫；同一對同方向只算前面那條；`outOf`、`inTo` 照 `order`。
   - `SPACE_KINDS` 加 `loops`；`fitsKind` 收 `type: "loop"`。
2. **迴路**（`shared/src/loop-find.ts`，`shared/test/loop-find.test.ts`）：一圈、兩個共用變數的迴路、互相連的兩條、R／B、排序與編號、`key`、上限與 `budget`。
3. **操作**（`shared/src/loop-ops.ts`，`shared/test/loop-ops.test.ts`）：`addVariable`、`addNextVariable`（連一條 ＋）、`connectVariables`（不能連到自己、已經有的不加）、`removeLoopItems`（變數連同連線）、`reverseLoopLinks`（反過來已經有的不動）、`setLoopText`、`setLoopColor`、`setLoopSign`、`setLoopDelay`、`setLoopNote`（名稱、藏起；順便拿掉不在的迴路）、`pasteLoops`、`invertLoop`。
4. **複製貼上**（`shared/src/loop-mermaid.ts`，`shared/test/loop-mermaid.test.ts`）：寫出、讀回記號與延遲、看不懂的字、接到已有的變數、寫出再讀回來一樣。
5. **伺服器**（`server/test/domain/loop-diagram.test.ts`、`server/test/http-loop-diagrams.test.ts`、`server/test/http-mcp-loops.test.ts`）：
   - `fitsBoard`、`checkLoopSave`、驗證。
   - 建立時放好 `chart`。
   - AI 生成與 CLI 回 `wrong_board_kind`；connector 的寫入工具拒絕，`read_space` 讀得到變數、連線與算出來的迴路。
   - 搜尋、`[[` 候選；匯出的 `.md`；`describeElement`。
6. **排版**（`web/src/loopdiagram/layout.ts`，`web/test/loop-layout.test.ts`）：一個迴路的變數成一圈、兩個迴路共用變數、不在迴路裡的、好幾塊、不重疊、一樣的資料一樣的位置、線的兩端在外框上、往外彎、標記在迴路中間、500 個元素的時間、方向鍵的 `neighbour`。
7. **編輯器**（`web/src/loopdiagram/`）：頁面、畫面、迴路清單、`loop-doc.ts`；單元測試在 `web/test/loopdiagram-page.test.tsx`（`Tab`、沒打字的新變數拿掉、`+`／`-`／`D`、刪除、貼上、迴路清單、面板）。
8. **接上其他地方**：`board-load.ts`、`SpaceRoute.tsx`、`SpacePanel.tsx`、`NewSpaceDialog`、`BoardArt`、`BoardCardView`、搜尋結果的種類名稱、`BOARD_TOOLS`。
9. **e2e**：
   - 新情境 `loopdiagram`：
     1. 新增白板選「系統循環圖」：清單與最近觀看寫「系統循環圖」，打開是空的、有「新增變數」，沒有下載 Excalidraw、心智圖、流程圖、類別圖的程式。
     2. 「新增變數」打字，`Tab` 接下一個（＋），再 `Tab` 一個，最後一個連回第一個：出現 R1，迴路清單列出「R1 增強」與經過的變數；重新整理還在。
     3. 選一條線按 `-`：變成 B1（調節），線旁邊寫 −；`D` 標延遲，畫出兩條短線；「反轉」把方向反過來，迴路不見。
     4. 第二個迴路共用一個變數：清單有兩個，各自成一圈、變數不重疊；點清單的一列只標亮那個迴路。
     5. 迴路改名「成長引擎」：標記旁邊寫名稱，重新整理還在；藏起標記後不畫、清單還在。
     6. 刪掉一個變數連同它的連線，迴路跟著不見；復原、重做。
     7. 複製成 Mermaid、貼上 Mermaid（記號與延遲、接到已有的變數）；看不懂的字說「有 N 行看不懂，沒有貼上」。
     8. 變數的提及打開文章，文章的「被提到」列出那個變數；搜尋找得到變數，點了選取它。
     9. 兩個分頁同時改：別的分頁的修改讀進來；同一個變數兩邊都改時說「有 1 個變數或連線在別的地方改過，已換成最新的內容」。
     10. 手機：點變數的「＋ 下一個」「連到…」「編輯」「刪除」，點連線的「＋／−」「延遲」「反轉」，名稱選單的「迴路」是底部抽屜。
     11. 訪客看公開的系統循環圖：看得到迴路與清單（可以標亮），不能改、沒有「＋ 變數」與改名。
     12. 白板卡：自由白板上放系統循環圖的白板卡，寫「系統循環圖」。
   - `space-panel`：閱讀時的白板面板列出系統循環圖、在面板裡打開與編輯，不下載 Excalidraw。
   - `privacy`：隱藏的系統循環圖的變數不出現在訪客的任何 API。
   - `perf`：500 個元素的系統循環圖打開 1 秒內、平移與顯示全部 ≥ 50fps、打字 ≤ 50ms；打開它不下載 Excalidraw、心智圖、流程圖、類別圖、AI 面板的程式，其他頁不下載它的程式。
   - `export`：`白板/<名稱>.md` 有 Mermaid、迴路與變數。
   - `connector`：`read_space` 讀到變數、連線與迴路，寫入工具拒絕。
10. **文件**：`CLAUDE.md`（白板的類型一段加上系統循環圖）、`AGENTS.md`、`docs/connector.md`、白板類型的設計（Task 8 完成）。
11. 跑全部測試（含全部 e2e）、獨立 review、PR、合併。
