# 系統循環圖（白板類型的 Task 8）

2026-11-26，Paul 的要求（[白板的類型](2026-11-26-board-types-design.md)）：除了自由白板、心智圖、流程圖與類別圖，還能建立專門的系統循環圖（causal loop diagram）。已經決定的有：

- 第一輪：系統循環圖和其他三種一樣，**一律自動排版、變數不能拖**（Paul 選 A：「我會盡量把每個迴路排成一圈」）。
- 草圖第 22 題：連線的記號用 ＋／−（台灣的書大多這樣寫），不用 s／o。
- 草圖第 23 題：程式自己找出每個迴路並判斷增強（R）或調節（B）：一個迴路裡 − 的數量是偶數就是增強，奇數就是調節。標記放在迴路中間，可以加名稱（例如「R1 成長引擎」）；旁邊列出所有迴路，點了把那個迴路標亮；可以把某個迴路的標記藏起來。（草圖說標記可以拖到別處；Paul 之後選了一律不能拖，所以標記的位置也是自動的。）
- 草圖第 24 題：變數是純文字、沒有框（教科書的畫法，選取時才有框）；連線是彎的；連線可以標「延遲」（中間兩條短線）。不做存量流量圖（stock and flow）。（草圖說拖中間的點改彎度、變數可以拖；同上，改成自動。）

2026-11-26 Paul：「全部都依照你建議的做，做到好再停下來」。所以下面九題都照我的建議：

1. 這個 Task 做編輯器，連同閱讀時的白板面板、搜尋、匯出。AI 生成與 Claude connector 是 Task 9。
2. 新的系統循環圖是空白的，中間有「新增變數」按鈕，下面寫「也可以貼上一行一個變數，或 Mermaid 的 flowchart（線上寫 + 或 −）」。
3. 變數：一段字（最多 1,000 字，可以多行、可以 `[[` 提及），畫成置中的字、最寬 180px，沒有框；可以選便利貼的五色當成字後面的淡色底。搜尋得到。
4. 連線：從原因到結果的一條彎的箭頭，記號是 ＋ 或 −（預設 ＋），畫在箭頭旁邊；可以標「延遲」。兩個變數之間同一個方向只有一條；不能連到自己。線上沒有字。
5. 迴路：自動找、自動編號（R1、R2…、B1、B2…，短的在前），標記是迴路中間一個轉的方向的圓箭頭，裡面寫 R1 或 B1，名稱寫在旁邊。「迴路」清單（工具列的按鈕）列出每個迴路：編號、增強或調節、名稱（擁有者可以改）、經過的變數，點了只標亮那個迴路；每個可以藏起標記。最多列 100 個。
6. 排版：每個迴路盡量排成一圈，共用變數的迴路靠在一起，沒有連在一起的各自一塊、由左到右排。連線是往迴路外面彎的曲線。變數的大小照畫出來的量；正在打字的變數用打字前的大小，打完才重排。
7. 操作照流程圖：「＋ 變數」加獨立的變數；`Tab` 接下一個變數（連一條 ＋）；變數的 ＋ 按了是 `Tab`、拖到別的變數就連過去；「連到…」；`Enter`／`F2`／雙擊／直接打字改字；選到連線時按 `+`、`-` 改記號、`D` 切換延遲；工具列「＋／−」「延遲」「反轉」「刪除」；`Delete` 刪變數連同它的連線；方向鍵移到那個方向最近的變數，`Alt`+方向鍵在選到的變數的連線之間輪流選；復原重做；`C`／`X`／`V` 複製成 Mermaid（`A -->|+| B`），貼上 Mermaid 或一行一個變數。
8. 手機：選到變數是「＋ 下一個」「連到…」「編輯」「刪除」，選到連線是「＋／−」「延遲」「反轉」「刪除」；「＋ 變數」「迴路」「顯示全部」在名稱的選單裡；「迴路」清單是底部抽屜。
9. 匯出成 `白板/<名稱>.md`：標題、Mermaid `flowchart LR`（線上寫 + 或 −，延遲加「延遲」）、「## 迴路」清單（「R1 增強 成長引擎：閱讀量 → 想法 → 寫作 → 閱讀量」）、「## 變數」清單（每個變數往外的連線「+ → 想法」）。

其他照流程圖與類別圖：復原重做、合併別的分頁、`?focus`、多選、面板、訪客只能看（可以看迴路清單、點了標亮）、試用版沒有、同樣的效能標準。

## 1. 範圍

- 類型 `loops`（`SPACE_KINDS`，名稱「系統循環圖」）：新增白板能選，清單與最近觀看的縮圖、白板卡、搜尋結果寫「系統循環圖」。
- 系統循環圖的編輯器（`web/src/loopdiagram/`，lazy）：桌機、手機、訪客。
- 閱讀時的白板面板能打開系統循環圖（和其他三種一樣）。「送到白板」、卡片牆、「加到這個白板」照舊只給自由白板。
- 搜尋、提及、被提到、`?focus`、匯出（`.md`）、`think read`／`read_space` 讀得到。
- 不做（Task 9）：AI 生成、connector 與 CLI 對系統循環圖的寫入。照舊拒絕：AI 生成與 CLI 回 409 `wrong_board_kind`；connector 的寫入工具說「connector 還不能改系統循環圖」，什麼都不改。

## 2. 資料（`shared/src/loop-diagram.ts`）

變數、連線、設定都是 `elements` 的一列，`data.type` 是 `"loop"`。版本、`base`、`revision`、搜尋、提及、訪客拿掉看不到的提及、刪白板、備份都照舊。

```ts
type LoopSign = "+" | "-";

// kind "node"；text 是變數的字（最多 1,000 字，可以多行、有提及）
interface LoopNodeData { type: "loop"; order: string; color?: FlowColor }

// kind "link"；text 一律是空的
interface LoopLinkData { type: "loop"; from: string; to: string; order: string; sign: LoopSign; delay?: true }

// kind "chart"；一張圖剛好一個，text 是空的
interface LoopChartData { type: "loop"; loops?: Record<string, LoopNote> }
interface LoopNote { name?: string; hidden?: true }   // 名稱最多 60 字、一行
```

- **迴路不存**，每次從連線算出來（`loopsOf`，見 3）。擁有者給迴路的名稱與「藏起標記」存在 `chart` 的 `loops`：key 是那個迴路經過的連線 id（排序、用空白接起來），所以迴路的變數改名、迴路裡的連線改了記號都還認得；迴路裡的連線被刪掉或改接到別處，那個迴路就不在了，它的名稱留在 `loops` 裡沒人用（下一次改 `loops` 時拿掉）。最多 200 個。
- **連線**：`from` 是原因、`to` 是結果；`sign` 是 ＋（同方向：原因多、結果也多）或 −（反方向）。`flowChartOf` 那種「兩端都在、不是自己連自己」的才算（`loopDiagramOf`）；同一對 `from`、`to` 有兩條時只算 `order` 前面那條（操作不會做出第二條，伺服器不擋）。
- `order` 是 fractional index、新的放最後；只用來決定迴路的編號與排版的起點。
- 建立系統循環圖時，同一個 transaction 放好 `chart`，沒有變數。
- `buildLoopNode`、`buildLoopLink`、`buildLoopChart`、`loopItemsOf`、`loopDiagramOf`（`classes`、`links`、`byId`、`linkById`、`outOf`、`inTo`、`chart`）。

## 3. 迴路（`shared/src/loop-find.ts`）

- `loopsOf(diagram, { max = 100, budget = 200_000 })`：Johnson 的演算法找出所有基本迴路（每個變數最多經過一次），每個迴路是 `{ key, nodes, links, kind: "R" | "B", minus }`。排序：變數少的在前，一樣多照迴路裡最前面（`order`）的變數、再照下一個。編號照排好的順序各自從 1 開始：`R1`、`R2`、`B1`。
- 找到 `max` 個或走了 `budget` 步就停，回 `{ loops, more: true }`，清單最後寫「還有更多迴路，只列出前 100 個」。
- 增強或調節：迴路裡 − 的條數是偶數就是 `R`（增強），奇數就是 `B`（調節）。
- 純函式，在網頁與伺服器（匯出）都用。

## 4. 排版（`web/src/loopdiagram/layout.ts`，純函式）

- 沒有連在一起（不分方向）的是一塊，各塊照最前面的變數的 `order` 由左到右排，太寬就換行（每列最寬約 2,400px）。
- 一塊裡：
  1. 起點：迴路由長到短，第一個迴路的變數照順序擺成一圈（半徑照變數的大小與個數）；下一個迴路有變數已經擺好時，沒擺的那幾個沿著一個新的圈擺在已擺好的那段旁邊、往這塊的中心外面；不在任何迴路裡的變數放在它最先連到的、已經擺好的變數外側。一樣的資料一定排出一樣的位置（沒有亂數）。
  2. 鬆弛：連線是彈簧（長度照兩端的大小）、每兩個變數互斥（只在同一塊裡），固定的步數（約 120 步，變數多時減少），溫度逐步降低。
  3. 最後把重疊的變數推開（以外框加 24px 的間距算），再把整塊平移到從 (0, 0) 開始。
- 線：從原因的外框邊緣到結果的外框邊緣的二次曲線，往迴路外面彎（屬於好幾個迴路的照編號最前面的那個；不屬於迴路的往前進方向的右邊彎），彎的程度是長度的 0.2。兩個變數互相連的兩條自然分到兩邊。記號（＋／−）畫在箭頭前面、曲線外側；延遲是曲線中點兩條和線垂直的短線。
- 迴路的標記：迴路裡變數中心的平均位置；和別的標記或變數疊到時往外推。轉的方向照那一圈在畫面上是順時針還是逆時針。
- 效能：500 個元素時排一次要在 100ms 內；排版只看結構與大小（變數的大小照 8px 取整），所以打字、選取、標亮不會重排。

## 5. 畫面（`web/src/loopdiagram/`）

- `LoopDiagramPage.tsx`（頁面：上方列、工具列、迴路清單、通知、存檔）、`LoopDiagramView.tsx`（變數是 HTML、線與標記是一個 SVG；平移是原生捲動，縮放是圖層的 `transform: scale`）、`LoopList.tsx`（迴路清單）、`loop-doc.ts`（元素與復原重做，`diagram/element-doc.ts`）。存檔、合併、平移縮放、節點的字、面板、離開前的檢查都和流程圖共用 `web/src/diagram/`。
- 變數：置中的字（`diagram/NodeWords.tsx`），有顏色時字後面是那個顏色的淡底（圓角）；選取時有藍框；滑過時下面出現 ＋（按了是 `Tab`，拖到別的變數就連過去）。改字用 `diagram/NodeEditor.tsx`（TipTap：多行、提及；`Shift`+`Enter` 換行、`Esc` 取消；新的變數沒打字就拿掉）。
- 連線：可以點選（線比畫出來的粗一點的透明線接點擊）；選取時是藍色。
- 標記：圓箭頭與 R1／B1，名稱在下面；點了標亮那個迴路（其他的淡掉），再點一次或 `Esc` 取消。藏起的不畫。
- 工具列（桌機）：「＋ 變數」、選到變數時「顏色」「連到…」，選到連線時「＋／−」（segmented）「延遲」「反轉」，「迴路」（打開右邊的清單，和「資訊」輪流開）、「顯示全部」、縮放。
- 迴路清單（`LoopList.tsx`，`diagram/use-overlay.ts` 的位置：桌機在右邊、手機與窄面板是底部抽屜）：每個迴路一列：R1（綠底）或 B1（橘底）徽章、「增強」「調節」、名稱（擁有者點了就地改，`Enter` 存、`Esc` 取消；訪客只看）、經過的變數「閱讀量 → 想法 → 寫作 → 閱讀量」（字太長截斷）、「藏起標記」／「顯示標記」（只有擁有者）。點一列標亮那個迴路並把它捲進畫面。沒有迴路時寫「還沒有迴路：把變數連成一圈就會出現」。
- 空的系統循環圖：中間「這張系統循環圖是空的」、「新增變數」按鈕與貼上的說明。
- 鍵盤與操作見上面第 7 題。變數之間沒有上下層，方向鍵找那個方向（±45°）最近的變數。
- 手機見第 8 題。
- 無障礙：`role="application"`、`aria-roledescription="系統循環圖"`、`aria-activedescendant`；變數的 `aria-label` 說出往外的連線（「閱讀量：＋ 到 想法；− 到 壓力」），連線的是「閱讀量 ＋ 到 想法，延遲」；訪客是 `role="region"`。迴路清單是 `role="list"`。

## 6. 複製與貼上（`shared/src/loop-mermaid.ts`）

- 複製：選到的變數與它們之間的連線寫成 Mermaid `flowchart LR`：變數 `A[閱讀量]`（id 照順序 A、B…，字照 `flow-mermaid.ts` 的寫法跳脫），連線 `A -->|+| B`、`A -->|−| B`，延遲寫 `A -->|+ 延遲| B`。
- 貼上：先用 `parseFlowPaste` 讀（所以一行一個變數的文字、Mermaid flowchart 都收），再把每條線上的字讀成記號：`+`、`＋`、`s`、`同` 是 ＋，`-`、`−`、`－`、`o`、`反` 是 −，沒有字是 ＋，後面有「延遲」或 `||`、`//` 是延遲；看不懂的字算看不懂的行（「有 N 行看不懂，沒有貼上」）。字和圖上已有的變數一樣（去掉提及與跳脫後完全一樣）的接到那個變數。同一對變數同一個方向已經有線的不再加。一次最多 500 個變數、1,000 條連線。

## 7. 伺服器

- `spaces.kind` 收 `loops`（`SPACE_KINDS`，不用新的 migration：`kind` 是文字）。`SpaceService.create` 放好 `chart`。
- `fitsBoard`：系統循環圖只收 `type: "loop"` 的 `node`、`link`、`chart`。
- `domain/loop-diagram.ts` 的 `checkLoopSave`：`chart` 的規則和流程圖、類別圖共用（`domain/diagram-chart.ts`：不能刪、不能有第二個），400 `invalid_loop_diagram`。連線的兩端在不在、會不會重複都不擋（畫的時候不算）。
- `http/validation.ts`：變數的字最多 1,000 字；連線的 `text` 是空的、`sign` 是 `+` 或 `-`、`delay` 只能是 `true`；`chart` 沒有字，`loops` 最多 200 個、key 最多 2,000 字、名稱最多 60 字一行、`hidden` 只能是 `true`。
- 搜尋：變數照舊用 `text`；結果的種類是「變數」（連線與 `chart` 沒有字，不進索引）。`[[` 候選列變數。
- `think read`／`read_space`：`{ kind: "node", id, text, color?, mentions }`、`{ kind: "link", id, from, to, sign, delay? }`、`{ kind: "chart", id, loops }`（`loops` 是算出來的清單：`{ label: "R1", kind: "R", name?, hidden?, nodes }`）。
- AI 生成、CLI 的寫入 409 `wrong_board_kind`；connector 的寫入工具說「connector 還不能改系統循環圖」（`BOARD_TOOLS`）。
- 匯出（`domain/export.ts`）：見第 9 題。

## 8. 測試

- 單元：`shared/test/loop-diagram.test.ts`（資料、`loopDiagramOf`）、`loop-find.test.ts`（找迴路、R／B、排序與編號、上限）、`loop-ops.test.ts`（操作）、`loop-mermaid.test.ts`（複製貼上）；`server/test/domain/loop-diagram.test.ts`、`server/test/http-loop-diagrams.test.ts`（建立、存檔規則、驗證、搜尋、AI 與 CLI 409、匯出）、`http-mcp-loops.test.ts`（讀、寫入被拒）；`web/test/loop-layout.test.ts`（每個迴路成一圈、不重疊、一樣的資料一樣的位置、500 個元素的時間）、`loopdiagram-page.test.tsx`。
- e2e：新情境 `loopdiagram`（見計畫），`space-panel`、`privacy`、`perf`、`export`、`connector` 各加一段。
