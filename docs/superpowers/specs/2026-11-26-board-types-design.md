# 白板的類型：設計

2026-11-26，依 Paul 的要求：「白板」變成統稱。除了現在的 Excalidraw 白板（改叫「自由白板」），還能建立專門的心智圖、流程圖、UML 類別圖、系統循環圖；它們都放在白板那一區（同一個清單、分組、公開與隱藏、白板卡、最近觀看）。

決定的過程在專案的討論串（第 1–24 題，草圖在 Library 的 `board-types/白板類型草圖.html`）。這份文件寫共通的架構與 Task 1（白板的類型＋心智圖）；Task 2 之後各自補一節。

## 決定

- 每種圖有自己的編輯器（不是 Excalidraw 加模板）：有結構、**一律自動排版**、用鍵盤快速加節點，不能隨手畫。只有自由白板能隨手畫。
- 現有的白板全部是「自由白板」，什麼都不變。類型在建立時選定，之後不能換。
- 節點裡是多行純文字加提及（`[[`，可以點，對方的「被提到」列出），搜尋得到（點了打開那張圖、選取那個節點）。不放圖片、嵌入、文字顏色。
- 公開與隱藏的規則和自由白板一樣，訪客只能看。
- 匯出：每張圖是一個 `.md`，裡面是 Mermaid（GitHub、Obsidian 畫得出來）與大綱；結構在 `data.json`。
- 試用版不加（新增白板沒有類型可選），維持「做好就固定」。
- 手機能看、能平移縮放，也能做基本編輯（改字、加節點、刪除）；拖曳重排只在桌機。
- 拆成九個 Task，一個 Task 一個 PR（2026-11-26 流程圖的第 1 題，Paul 同意把流程圖的 AI 生成與 connector 拆出來；類別圖的第 1 題，類別圖與系統循環圖也一樣拆）：
  1. 白板的類型＋心智圖編輯器
  2. 心智圖的 AI 生成與 Claude connector（2026-11-26 做好，見 [2026-11-26-mindmap-ai-connector-design.md](2026-11-26-mindmap-ai-connector-design.md)）
  3. 心智圖和讀書的連動：閱讀時的白板面板能打開心智圖來看與編輯；「送到白板」「加到這個白板」照舊只給自由白板（第 6 題，Paul 選 C；2026-11-26 做好，見 [2026-11-26-mindmap-reading-panel-design.md](2026-11-26-mindmap-reading-panel-design.md)）
  4. 流程圖的編輯器（白板面板也能開；2026-11-26 做好），見 [2026-11-26-flowchart-design.md](2026-11-26-flowchart-design.md)
  5. 流程圖的 AI 生成與 Claude connector（2026-11-26 做好，見 [2026-11-26-flowchart-ai-connector-design.md](2026-11-26-flowchart-ai-connector-design.md)）
  6. 類別圖的編輯器（白板面板也能開；2026-11-26 做好），見 [2026-11-26-class-diagram-design.md](2026-11-26-class-diagram-design.md)
  7. 類別圖的 AI 生成與 Claude connector（2026-11-26 做好，見 [2026-11-26-class-diagram-ai-connector-design.md](2026-11-26-class-diagram-ai-connector-design.md)）
  8. 系統循環圖的編輯器（自動排版、不能拖，Paul 選 A；白板面板也能開；2026-11-26 做好），見 [2026-11-26-loop-diagram-design.md](2026-11-26-loop-diagram-design.md)
  9. 系統循環圖的 AI 生成與 Claude connector（2026-11-26 做好），見 [2026-11-26-loop-diagram-ai-connector-design.md](2026-11-26-loop-diagram-ai-connector-design.md)

## 資料

### 白板的類型

- `spaces.kind`（schema v48，`NULL` 是自由白板）：`mindmap`、之後的 `flowchart`、`classes`、`loops`。`shared/src/model.ts` 的 `SPACE_KINDS`、`SpaceKind`；`SpaceRecord.kind?`（沒有就是自由白板，所以舊的回應、試用版、CLI 讀到的都不變）。
- `POST /api/spaces` 收 `{ name, kind? }`；`PATCH` 不收 `kind`（多帶的當 400 `invalid_body`）。建立心智圖時伺服器在同一個 transaction 放好中心主題（`text` 是白板名稱）。
- 訪客拿到的 space 帶 `kind`（畫得出來就要知道是什麼圖；不透露別的東西）。

### 節點與連線都是元素

圖表的每個節點、每條連線都是 `elements` 的一列（和便利貼同一張表），所以這些照舊沿用、不用另外寫：

- 每個元素的 `version` 與 `base`（`CanvasService.save` 的 `planSave`），兩個分頁、CLI、AI 都不會默默蓋掉對方；`revision` 讓開著的頁面知道別人改過。
- `text` 進搜尋索引（`writeSearch`）與提及（`element_links`），所以搜尋、`[[` 候選、被提到、`lookup` 都認得節點。
- 訪客：`CanvasService.open` 照樣拿掉看不到的提及標籤（`redactMentions`）、隱藏與不存在一樣。
- AI 生成的「復原這次」存每個元素寫入前的樣子（`agent_changes`），之後的 Task 直接用。
- 最近觀看、刪白板（元素一起刪）、R2 備份。

新的元素 kind：`node`（節點）與 `link`（連線）與 `chart`（流程圖的設定），後兩個是 Task 4 的流程圖加的。`data` 不是 Excalidraw 的資料，是那種圖自己的結構（`data.type` 說是哪一種圖的節點）。`WRITABLE_ELEMENT_KINDS` 加上 `node`。

**每種白板只收它自己的元素**（`domain/board-kind.ts` 的 `fitsBoard`，存檔時檢查，`http/validation.ts` 先擋格式）：自由白板只收 Excalidraw 的那幾種 kind，心智圖只收 `type: "mind"` 的 `node`。不合的整批 400 `invalid_body`；用 CLI、connector、AI、「加到這個白板」、「送到白板」往心智圖放自由白板的東西一律 409 `wrong_board_kind`（Task 2 接上 AI 生成與 connector 對心智圖自己的做法）。

### 心智圖的節點

```ts
// kind "node"; text 是節點的字（多行、可以有提及）
interface MindNodeData {
  type: "mind";
  /** 父節點；只有中心主題是 null（一張圖剛好一個） */
  parent: string | null;
  /** 在兄弟之間的順序（fractional index，同時插入不用改別人；一直插在同一個空隙會變長，超過 48 字時那一層的兄弟換成新的短 key，伺服器最多收 64 字） */
  order: string;
  /** 主分支（中心的子節點）的顏色；沒有就照順序自動配 */
  color?: MindColor;
  /** 收合：子節點不畫 */
  folded?: true;
  /** 只在中心主題：左右平衡（預設）或往右長 */
  layout?: "right";
}
```

- `shared/src/mind-map.ts`：`mindNodeData`（自己寫的檢查：只收這幾個欄位，`order` 要是 fractional-indexing 讀得懂的 key）、`MIND_TEXT_MAX`（一個節點最多 5,000 字，網頁打字時截掉、伺服器多的整批 400）、`buildMindNode`、`mindTree`（從一堆元素組成樹：父節點不在了或繞成圈的節點**接到中心底下**，不會消失）、`mindOutline`（縮排文字）、`parseOutline`（貼上的縮排文字、Markdown 清單 → 子樹）、`mindMermaid`。
- 伺服器的規則（`domain/mind-map.ts`，`CanvasService.save` 在 `planSave` 之前呼叫）：不能新增第二個中心主題、不能刪中心主題、`parent` 與 `order` 要合格；其他（父節點是不是還在）不檢查，畫的時候接到中心。
- 顏色是網站的資料夾顏色（`red`、`orange`、`yellow`、`green`、`blue`、`purple`、`pink`），沒選的主分支依順序輪流用。

## 畫面

### 新增與清單

- 「新增白板」對話框先選類型（五張小卡：自由白板、心智圖、流程圖、類別圖、系統循環圖；還沒做的類型不出現），預設是這台裝置上次選的（localStorage `think.newBoardKind`），再填名稱與誰看得到。試用版沒有類型可選。
- 白板清單、最近觀看：圖表類的縮圖是那個類型的示意圖案（`pages/board-thumb.ts`，不是實際內容；有封面照舊用封面），名稱下面寫類型（「心智圖」）。白板卡、搜尋結果的白板列、`lookup` 的白板摘要也帶類型（`SpaceTargetSummary.boardKind`），白板卡寫「心智圖」。
- 白板面板（閱讀時的）與「送到白板」的白板清單在 Task 1 只列自由白板（Task 3 讓面板也能開心智圖；「送到白板」照舊只列自由白板）。

### 打開白板

- 網址照舊 `/s/<id>`。`App.tsx` 的 `/s/:spaceId` 換成 `pages/SpaceRoute.tsx`：先讀 `GET /api/spaces/<id>/elements`（同時，知道類型時就先載入那個編輯器的程式），讀到後依 `space.kind` 畫自由白板（把讀好的資料交給 `SpaceCanvas`，不再讀一次）或心智圖。知道類型的地方（白板清單、最近觀看、搜尋、白板卡、提及摘要）把 id → 類型記在 `pages/board-kinds.ts`。**打開心智圖不下載 Excalidraw；打開首頁、自由白板、訪客頁不下載心智圖的程式**。

### 心智圖編輯器（`web/src/mindmap/`，lazy）

- 自己畫（不用圖表套件）：節點是 HTML（字、提及的連結），線是一個 SVG，兩者在同一個圖層裡，縮放只改這個圖層的 `transform: scale`。**平移是原生捲動**（modern-web-guidance 的 2D panning：`overflow: auto`、`touch-action: pan-x pan-y`、`overscroll-behavior: none`）：捲動的面是「這個縮放下的整張圖＋四邊各半個畫面」，所以任何節點都能捲到正中間；圖長大縮小時中心主題在畫面上不動，縮放以游標（捏合的兩指中間）為準。
- 排版（`mindmap/layout.ts`，純函式、單元測試）：節點的大小**照畫出來的量**（第一次畫好、還沒顯示前量，之後字變了或提及的名稱回來時用 `ResizeObserver` 再排，都在同一個畫面內），換行寬度中心 280px、其他 240px；整棵樹由下往上算每個分支的高度，左右平衡時主分支照順序分到右邊與左邊（右邊先放一半，數量相近）；收合的分支不排。打開時的縮放是「整張圖放得下」，限制在 50%–100%，放得下就置中，放不下就以中心主題為中心。
- 樣子（草圖 A）：中心是深色圓角框、主分支是彩色圓角框、其他是文字加同色底線，線是彎的；收合的節點旁邊是一個寫著收了幾個的小圓圈。
- 操作（桌機）：
  - 點選；`Shift`／`⌘`+點 多選。
  - `Tab` 加子節點、`Enter` 加同層（中心沒有同層）、直接打字或 `F2` 改字、`Shift`+`Enter` 換行、`Enter` 或點外面完成、`Esc` 取消；`Delete`／`Backspace` 刪除（連底下的，中心不能刪）。
  - 方向鍵：往父節點、子節點的方向與兄弟之間移動（左右平衡時，左邊的分支方向相反）。
  - `Space` 收合或展開。
  - 拖曳：拖到另一個節點上就變成它的最後一個子節點，拖到兩個兄弟之間就插在那裡（有插入線）；不能拖到自己底下。
  - `⌘`/`Ctrl`+`C`／`X` 把選取的分支複製成縮排文字（別的地方也貼得上），`⌘`/`Ctrl`+`V` 把縮排文字或 Markdown 清單貼成選取節點底下的一串（每行一個節點）。
  - `⌘`/`Ctrl`+`Z` 復原、`⌘`/`Ctrl`+`Shift`+`Z` 重做（這個分頁裡做過的事）。
  - 工具列：左右平衡／往右、主分支的顏色（選到主分支時）、收合或展開（選到有子節點的）、顯示全部、放大縮小（按工具列不會把鍵盤從圖上拿走）。
  - 滑鼠滾輪與觸控板平移、`⌘`/`Ctrl`+滾輪與觸控板的捏合縮放、拖背景平移。
  - 收合的分支旁邊的數字按了就展開；滑過有子節點的節點，旁邊出現「−」收合。
  - 新加的節點沒打字就完成（或按 `Esc`）時拿掉；完成時去掉字前後的空白。
- 編輯節點的字用 TipTap（和便利貼同一套提及候選，但沒有文字顏色；按下編輯時才載入），平常的節點只畫靜態的 HTML（效能）。
- 手機：單指捲動平移（原生）、雙指縮放；點一下選取，選取後底部一列「＋子節點」「＋同層」「編輯」「刪除」「收合／展開」；不能拖曳重排。工具列在手機上不出現，「顯示全部」在白板名稱的選單裡。
- 無障礙：擁有者的圖是 `role="tree"`（`aria-multiselectable`，焦點留在整張圖上，用 `aria-activedescendant` 指到選取的節點），節點是 `treeitem`（`aria-level`、`aria-setsize`、`aria-posinset`、`aria-expanded`、`aria-selected`），方向鍵移動選取（WAI-ARIA tree 的做法）；訪客的是 `role="region"`。圖有焦點、沒選取節點時整張圖有焦點框。
- 上方列和自由白板一樣：返回、名稱（點了打開「編輯白板」：改名、公開、封面、分組、刪除）、搜尋、被提到。AI 生成在 Task 2 加上（工具列的「AI 生成」，手機在名稱的選單裡）。
- 存檔：存檔的佇列搬到 `save/element-queue.ts`，不綁 Excalidraw（`QueueAdapter` 說怎麼把元素轉成 `ElementInput`、能不能存），自由白板的 `canvas/save-queue.ts` 是 Excalidraw 的 adapter，心智圖有自己的；停 0.8 秒送一次、離開時 keepalive、有沒存的修改時離開會提醒、同步燈（`reportSave`）照舊。打字中的字每 0.4 秒寫進圖（所以也會存），完成時才算一步復原。
- 圖的狀態在 `mindmap/mind-doc.ts`（節點、復原與重做（最多 200 步，一次操作一步）），每個操作是 `mindmap/tree-ops.ts` 的純函式（加、刪、搬、收合、顏色、貼上），回傳「之前／之後」的變更。
- 別人改過（另一個分頁、之後的 AI 與 connector）：`revision` 變了就讀一次元素，把這裡沒在改的節點換成新的（`mindmap/remote.ts`），不用重新整理；這裡有改、別人也改了的節點（衝突），換成伺服器的版本並說「有 N 個節點在別的地方改過，已換成最新的內容」。正在打字的節點先不換，打完再換（打字中存不進去的字也一樣）；讀元素時這個分頁自己的存檔還沒回來的話，那次讀到的不用，等存完再讀（不然剛存的節點會被當成別處刪掉）；讀不到（離線）就下次再試，不會從此不再檢查。還有存不進去的衝突時離開頁面先問。
- `?focus=<節點 id>`：選取並捲到那個節點，它在收合的分支裡時這次先展開給你看（不存）；讀完就從網址拿掉（和自由白板一樣）。
- 訪客：只有平移縮放、顯示全部；不能選取編輯，收合的分支可以點數字展開來看（不存），提及照樣能點到公開的東西。

## 匯出

- `白板/<名稱>.md`（自由白板照舊是 `.excalidraw`）：標題、一段 Mermaid `mindmap`（提及只留名稱，Mermaid 會吃的字元處理掉）、一個縮排的大綱清單（提及照文章匯出的規則：文章、白板變成相對連結，其他只留字）。`data.json` 的白板帶 `kind`，節點照舊在元素裡。

## 效能

- perf 情境加一張 500 個節點的心智圖（4 層：8 個主分支、各 6 個分支、各約 9 個節點；八分之一是兩行、十分之一有提及）：打開到畫好 1 秒內、平移（約 100% 與顯示全部）≥ 50fps、在節點裡打字 ≤ 50ms，和自由白板同一套標準。
- 自由白板改成先讀資料再畫，不能變慢（perf 照舊要過）。

## 不做（Task 1）

- AI 生成、CLI、connector 對心智圖的讀寫（Task 2；Task 1 時它們對心智圖回 `wrong_board_kind`，`read_space`／`think read` 列出節點的字，不會壞）。
- 白板面板與「送到白板」「加到這個白板」（Task 3）。
- 節點的圖片、嵌入、文字顏色、浮動節點、節點之間額外的關聯線、下載成圖片、依類型篩選。

## 測試

- 單元：`shared` 的 `mind-map.ts`（`mindTree` 的孤兒與迴圈、`parseOutline`、`mindOutline`、`mindMermaid` 的跳脫）；`server` 的 `domain/board-kind.ts`、`domain/mind-map.ts`、建立心智圖、各種錯放的 409／400；`web` 的 `mindmap/layout.ts`、鍵盤操作的指令（純函式）、`save-queue` 改完照舊的測試。
- e2e：見討論串列給 Paul 確認的清單（新情境 `mindmap`，加上 `privacy`、`perf`、`export`、`connector`、`trial`）。
