# 類別圖（白板類型的 Task 6）

2026-11-26，Paul 的要求（[白板的類型](2026-11-26-board-types-design.md)）：除了自由白板、心智圖與流程圖，還能建立專門的 UML 類別圖。已經決定的有：

- 草圖第 19 題：雙擊類別打開右邊的小框，裡面改名稱、種類（class、interface、abstract、enum），成員寫在一個文字框，一行一個。enum 的一行是一個值。
- 草圖第 20 題：六種關係（繼承、實作、組合、聚合、關聯、相依）。從類別邊上拖到另一個類別建立，之後能改種類與方向。兩端可以寫多重性與角色名稱，線中間可以有字（例如 «use»）。不做 package、註解、泛型的特別畫法。
- 草圖第 21 題：只有自動排版。父類別與介面在上，子類別與實作在下，有關聯的盡量靠近。
- 第一輪第 2 題：類別圖可以切「上到下」「左到右」。

Task 6 的九題，Paul 都回「照建議」：

1. 這個 Task 做編輯器，連同閱讀時的白板面板、搜尋、匯出。AI 生成與 Claude connector 是 Task 7；系統循環圖順延成 Task 8（編輯器）與 Task 9（AI 與 connector）。
2. 新的類別圖是空白的，中間有一個「新增類別」按鈕，下面寫「也可以貼上 Mermaid 的 classDiagram」。
3. 類別：名稱一行（最多 100 字）、四種種類、成員一行一個（認得草圖與 Mermaid 兩種寫法；有括號的是方法，`static` 畫底線、`abstract` 畫斜體）、顏色是便利貼的五色或白色。名稱與成員搜尋得到。
4. 每個類別有一個選填的「說明」，可以打字和用 `[[` 提及，畫在類別最下面一格。名稱與成員不能提及。
5. 箭頭與菱形一律畫在被指到的那一端。繼承、實作、組合、聚合決定上下；關聯、相依只讓兩邊靠近。繼承同一個父類別的線合成一條。直角線。類別可以連到自己（繼承、實作除外）。
6. 「＋ 類別」加獨立的類別；`Tab` 加子類別（interface 是實作，enum 沒有）；從 ＋ 拖或「連到…」建立關係，預設「關聯」；`Enter`／`F2`／雙擊打開小框，直接打字改名稱。
7. 選到關係：「種類」「反轉」「編輯」（兩端的多重性與角色、中間的字）「刪除」。中間的字搜尋得到；不能拖線的頭尾。
8. 複製成 Mermaid classDiagram；貼上 Mermaid 變成類別與關係，名稱和圖上的一樣就當成同一個；看不懂的行說「有 N 行看不懂，沒有貼上」；一般的多行文字一行一個類別。
9. 手機：選到類別是「＋ 子類別」「連到…」「編輯」「刪除」，選到關係是「種類」「反轉」「編輯」「刪除」；小框是底部抽屜。

其他照流程圖：復原重做、合併別的分頁、`?focus`、多選、面板、訪客只能看、試用版沒有、匯出成 .md、同樣的效能標準。

## 1. 範圍

- 類型 `classes`（`SPACE_KINDS`，名稱「類別圖」）：新增白板能選，清單與最近觀看的縮圖、白板卡、搜尋結果寫「類別圖」。
- 類別圖的編輯器（`web/src/classdiagram/`，lazy）：桌機、手機、訪客。
- 閱讀時的白板面板能打開類別圖（和心智圖、流程圖一樣）。「送到白板」、卡片牆、「加到這個白板」照舊只給自由白板。
- 搜尋、提及、被提到、`?focus`、匯出（`.md`）、`think read`／`read_space` 讀得到。
- 不做（Task 7）：AI 生成、connector 與 CLI 對類別圖的寫入。照舊拒絕：AI 生成與 CLI 回 409 `wrong_board_kind`；connector 的寫入工具說「connector 還不能改類別圖」，什麼都不改。（Task 7 做好了：AI 生成與 connector 有類別圖自己的工具，見 [2026-11-26-class-diagram-ai-connector-design.md](2026-11-26-class-diagram-ai-connector-design.md)；CLI 照舊 409。）

## 2. 資料（`shared/src/class-diagram.ts`）

類別、關係、設定都是 `elements` 的一列，`data.type` 是 `"class"`。版本、`base`、`revision`、搜尋、提及、訪客拿掉看不到的提及、刪白板、備份都照舊。

```ts
type ClassKind = "class" | "interface" | "abstract" | "enum";
type ClassRelation = "inherit" | "implement" | "compose" | "aggregate" | "associate" | "depend";
//                    繼承        實作          組合        聚合          關聯          相依

// kind "node"；text 是「名稱、成員、說明」一行一行接起來（見下面）
interface ClassNodeData { type: "class"; of?: "interface" | "abstract" | "enum"; members: number; order: string; color?: FlowColor }

// kind "link"；text 是線中間的字（一行、最多 100 字，存成跳脫的：不會是提及或顏色）
interface ClassLinkData {
  type: "class"; rel: ClassRelation; from: string; to: string; order: string;
  fromEnd?: ClassEnd; toEnd?: ClassEnd;
}
interface ClassEnd { mult?: string; role?: string }   // 多重性最多 20 字、角色最多 40 字，一行

// kind "chart"；一張類別圖剛好一個，text 是空的
interface ClassChartData { type: "class"; direction?: "lr" }   // 沒有是上到下
```

- **類別的字**：`text` 的第一行是名稱，接著 `members` 行是成員，剩下的是說明。名稱與成員存成跳脫的（`literalText`），所以不會變成提及或顏色；說明可以有提及。這樣搜尋（`search_docs` 照舊用 `text`）、`[[` 候選與提及摘要（第一行是名稱）、被提到、訪客拿掉看不到的提及都不用改。`classParts(text, members)` 拆成 `{ name, members, note }`，`classText(parts)` 接回去（去掉成員的空行、說明前後的空白）。整段最多 5,000 字（`CLASS_TEXT_MAX`），名稱最多 100 字，成員最多 200 行。
- **種類** 存在 `of`，沒有是一般的 class。
- **關係的方向**：記號一律畫在 `to` 那一端。
  - 繼承：`from` 是子類別，`to` 是父類別（空心三角形）。
  - 實作：`from` 是實作的類別，`to` 是介面（虛線、空心三角形）。
  - 組合、聚合：`from` 是部分，`to` 是整體（實心、空心菱形）。
  - 關聯：`from` 用到 `to`（實線、開口箭頭）。
  - 相依：`from` 相依 `to`（虛線、開口箭頭）。
  - 「反轉」對調 `from`、`to` 與兩端的多重性、角色。
- **連到自己**：組合、聚合、關聯、相依可以（`from` 等於 `to`）；繼承、實作不行。
- **`order`** 是 fractional index（做出來的順序），排版用它決定先後。
- `shared/src/class-diagram.ts`：`classNodeData`、`classLinkData`、`classChartData`（只收這些欄位）、`isClassItem`、`classItemsOf`、`buildClassNode`、`buildClassLink`、`buildClassChart`、`classDiagramOf(elements)`（圖的結構：類別、畫得出來的關係（兩端都在；連到自己只限四種）、每個類別的關係、`chart`、方向）。
- `shared/src/class-members.ts`：`readMember(line)` → `{ text, method, isStatic, isAbstract }`：有 `(` 的是方法；`static` 開頭（可見性之後）或結尾 `$` 是 static；`abstract` 開頭或結尾 `*` 是 abstract；畫出來的字拿掉這幾個記號。認得兩種寫法：`- id: string`、`+ get(id: string): Space`，以及 Mermaid 的 `+String id`、`+getName() String`。

### 伺服器

- **每種白板只收自己的元素**（`domain/board-kind.ts` 的 `fitsBoard`）：類別圖只收 `type: "class"` 的 `node`、`link`、`chart`；別種白板不收它們。
- **規則**（`domain/class-diagram.ts` 的 `checkClassSave`，和流程圖的 `checkFlowSave` 共用 `chart` 的規則）：不能刪 `chart`、不能變成別的、不能有第二個（沒有時可以補一個），錯了是 400 `invalid_class_diagram`。關係的兩端在不在不檢查（不畫）。
- **驗證**（`http/validation.ts`）：類別的資料剛好是那幾個欄位、`members` 不超過 `text` 的行數、字最多 `CLASS_TEXT_MAX`；關係的資料（`rel`、兩端、連到自己只限四種、多重性與角色的長度、一行），中間的字一行、最多 200 字（跳脫會多字元）、不能有提及與顏色；`chart` 沒有字。
- 建立類別圖（`POST /api/spaces` 帶 `kind: "classes"`）時，在同一個 transaction 放好 `chart`。沒有類別。
- `fitsKind`：`node`、`link`、`chart` 也收 `type: "class"`。
- **搜尋**：類別的名稱、成員、說明與關係中間的字搜得到；結果的種類是「類別」「關係」，點了打開類別圖、選取它。
- **`[[` 候選**：列類別（名稱）；關係、`chart` 不列。
- **被提到**：說明裡的提及寫進 `element_links`。
- 卡片牆、最近觀看照舊不列這些元素。

## 3. 排版（`web/src/classdiagram/layout.ts`，純函式）

分層排版（Sugiyama 的做法），自己寫、不用套件。以下用「上到下」說明；「左到右」把兩個軸對調。

1. **哪些關係決定上下**：繼承、實作、組合、聚合（`to` 在 `from` 的上面）。繞成圈的，照 `order` 走時指回去的那條不算。
2. **層**：沒有往上的關係的類別在第 0 層，其他是它上面那些類別最下面一層的下一層（最長路徑）。只有關聯、相依的類別，放在它第一個（照 `order`）有層的關聯對象那一層；都沒有的在第 0 層。
3. **連在一起的是一塊**（不管關係的種類），各塊照第一個類別的 `order` 由左到右排，中間空 80px。
4. **每一層裡的左右順序**：先照 `order`，再用 barycenter（上下兩層連到的類別的平均位置）來回調整幾次，減少交叉；關聯、相依的兩邊在同一層時排在相鄰。跨好幾層的關係，經過的每一層留一個位置（虛擬點），線才不會穿過類別。
5. **左右位置**：每一層由左到右排，類別之間 40px；再讓父類別對準它的子類別的中間、子類別對準父類別（來回幾次，不重疊、不換順序）。
6. **上下位置**：每一層的高度是那層最高的類別，類別頂端對齊。層與層之間至少 56px，要多畫幾條橫線時加高。
7. **線**（直角）：
   - 往上的關係從 `from` 的上邊出去，到兩層之間的空隙轉彎，再從 `to` 的下邊進去。
   - **繼承同一個父類別的線合成一條**：在空隙裡共用一條橫線，從父類別下邊的中間一個三角形進去。實作同一個介面的也一樣。
   - 同一層的關係：相鄰的畫一條橫線，從側邊出入；中間隔著別的類別時，從上面的空隙繞過去。
   - 一個類別同一邊有好幾條線時，出入的點沿著那一邊錯開。
   - 同一個空隙裡的橫線錯開高度，不疊在一起。
   - 連到自己：從右邊出去，繞一個小方圈回到右邊。
8. **字**：多重性與角色放在線的兩端旁邊；中間的字放在最長那一段的中間，有底色、最寬 120px，超過的用「…」，滑過看全文。

類別的大小照畫出來的量（`ResizeObserver`）：寬度是最長的那一行，最窄 120px、最寬 320px（超過的換行）。

## 4. 畫面

### 樣子（照草圖）

- 類別是 HTML 的框（圓角 6px、`--line` 的框線），分成幾格：
  - 名稱格：種類（«interface»、«abstract»、«enumeration»，灰色小字）、名稱（粗體置中；abstract 是斜體）。
  - 屬性格、方法格（等寬字；static 畫底線、abstract 斜體）。兩格都空時只畫一條線；enum 只有一格，放它的值。
  - 說明格：有說明才畫，灰色小字、可以點提及。
- 顏色是便利貼的顏色（`--note-*`），白色是 `--bg`。選取的類別與關係用 `--focus-ring` 的顏色標出來。
- 關係是一個 SVG：線、記號（`marker`）；多重性、角色、中間的字是 HTML 的小籤。
- 縮放與平移、打開時的縮放和流程圖一樣（`diagram/use-viewport.ts`）。
- 空白的類別圖：中間是「新增類別」按鈕（`.lg`）與一行灰字「也可以貼上 Mermaid 的 classDiagram」（`.empty-state`）。

### 編輯類別的小框（`ClassEditor.tsx`）

桌機是圖右邊的一張卡片（寬 320px，和 AI 生成面板同一個位置，兩個輪流開）；手機與窄的面板是底部抽屜。

- 名稱（一行輸入框，最多 100 字）。
- 種類（`.segmented`：class、interface、abstract、enum）。
- 成員（等寬字的 `textarea`，一行一個；enum 時標題是「值」）。下面一行灰字說明寫法。
- 顏色（六個色點）。
- 說明（和流程圖節點同一個編輯器：多行、`[[` 提及）。
- 打字馬上畫到圖上；一個欄位改完（離開欄位或關掉小框）是一步復原。`Esc` 或 ✕ 關掉。
- 新加的類別（「＋ 類別」、`Tab`）沒有名稱、沒有成員、沒有說明就關掉時，拿掉它與接它的關係。

### 編輯關係的小框

選到關係按「編輯」、`Enter`、`F2` 或雙擊：

- 起點（`from` 的類別名稱）：多重性（輸入框，旁邊的選單有 1、0..1、*、1..*、0..*）、角色。
- 終點：同上。
- 中間的字（一行，最多 100 字）。

### 操作（擁有者，桌機）

- **選取**：點類別或關係；`Shift`／`⌘`+點多選。拖背景平移，點背景取消選取。
- **方向鍵**：移到那個方向最近的類別；沒選東西時選第一個類別。選到關係時，往上、左是 `to`，往下、右是 `from`（上到下時）。
- **`Alt`＋方向鍵**：在選到的類別的關係之間輪流選（往下、右是下一條，往上、左是上一條）；選到關係時，在它出發的那個類別的關係之間換。
- **「＋ 類別」**（工具列）：在最後面加一個類別，選取並打開小框。
- **`Tab`**（或點類別下邊的 ＋）：加一個子類別（繼承；interface 是實作），放在它下面，打開小框。enum 沒有 ＋、`Tab` 沒有作用。
- **＋ 拖到另一個類別**：建立一條關聯（`from` 是拖的那個）。拖到別處取消。
- **「連到…」**（選到一個類別時）：點目標，或用方向鍵移、`Enter` 連，`Esc` 取消。可以點自己（連到自己）。新的關係是「關聯」。
- **改**：`Enter`、`F2`、雙擊打開小框；直接打字打開小框、從名稱開始改。選到關係時打開關係的小框。
- **刪除**（`Delete`／`Backspace`）：刪掉選取的類別、關係，以及接著被刪類別的關係。
- **工具列**：
  - 「＋ 類別」。
  - 「上到下」「左到右」。
  - 選到類別：「種類」（四種，可以一次換好幾個）、「顏色」、「連到…」。
  - 選到關係：「種類」（六種，連到自己的不能換成繼承、實作）、「反轉」、「編輯」。
  - 「顯示全部」、放大縮小。按工具列不會把鍵盤從圖上拿走。
- **復原重做**：`⌘`/`Ctrl`+`Z`、`⌘`/`Ctrl`+`Shift`+`Z`／`Y`。
- **複製、剪下、貼上**（`⌘`/`Ctrl`+`C`／`X`／`V`）：
  - **複製**：選取的類別與它們之間的關係寫成 Mermaid（`classDiagram`，左到右時多一行 `direction LR`）。名稱是合法的 Mermaid 名稱就直接用，不然用 `C1`、`C2` 加上 `["名稱"]`。`static` 寫成 `$`、`abstract` 寫成 `*`。說明寫成 `note for`。
  - **貼上 Mermaid**（`shared/src/class-mermaid.ts`）：`classDiagram` 開頭，也可以包在 ```` ```mermaid ```` 裡。認得：
    - `class A`、`class A { … }`（成員一行一個）、`class A["名稱"]`、`class A~T~`（名稱變成 `A<T>`）、`A : +成員`。
    - `<<interface>>`、`<<abstract>>`、`<<enumeration>>`／`<<enum>>`（寫在 `class` 裡或 `<<…>> A`）。
    - 關係：`<|--`、`--|>`（繼承）、`<|..`、`..|>`（實作）、`*--`、`--*`（組合）、`o--`、`--o`（聚合）、`-->`、`<--`、`--`（關聯）、`..>`、`<..`、`..`（相依）；兩端的 `"多重性"`、`: 中間的字`。
    - `note for A "字"` 是 A 的說明；`direction LR`。
    - 略過不算看不懂的：`%%` 註解、`classDef`、`style`、`cssClass`、`click`、`callback`、`link`、`namespace { … }`（裡面的照樣讀）、`note "…"`（沒有 for 的）。
    - 名稱和圖上已有的類別一樣時就是那一個（接上去，不另外加；新的成員加在它後面），不然是新的類別。
    - 看得懂的照樣貼上，看不懂的行略過，說「有 N 行看不懂，沒有貼上」（和流程圖一樣）。一次最多 500 個類別、1,000 條關係。
  - **貼上一般的文字**：一行一個類別（去掉清單符號）。
- **提及**：點說明裡的提及，打開那個東西。
- **`?focus=<類別或關係>`**：選取並捲到它，讀完從網址拿掉。在面板裡用面板給的。

### 手機

- 單指捲動、雙指縮放，點一下選取。
- 選到類別：底部一列「＋ 子類別」「連到…」「編輯」「刪除」（enum 沒有「＋ 子類別」）。
- 選到關係：底部一列「種類」「反轉」「編輯」「刪除」。
- 「＋ 類別」、方向、「顯示全部」在白板名稱的選單裡。小框是底部抽屜。

### 訪客

- 只能平移縮放與「顯示全部」，不能選取。說明裡的提及照樣能點到公開的東西（看不到的拿掉名字）。
- 隱藏的與不存在的一樣找不到。

### 無障礙

- 擁有者的圖是 `role="application"`、`aria-roledescription="類別圖"`，用 `aria-activedescendant` 指到選取的類別或關係。
- 類別的 `aria-label`：「介面 SpaceRepository：2 個方法。被 SqliteSpaceRepository 實作」；關係：「繼承：Sticky 繼承 Element」。
- 訪客的是 `role="region"`。

### 頁面的其他部分（和流程圖一樣）

上方列、存檔、同步燈、搜尋、資訊（被提到）、別處改過的合併（「有 N 個類別或關係在別的地方改過，已換成最新的內容」）、面板裡的行為。類別圖沒有「AI 生成」（Task 7）。

## 5. 共用

用 `web/src/diagram/` 的 `element-doc.ts`、`remote.ts`、`use-board-sync.ts`、`use-viewport.ts`、`NodeEditor.tsx`（說明）、`NodeWords.tsx`。流程圖的 `FLOW_COLORS` 是顏色。`chart` 的規則抽成 `domain/diagram-chart.ts` 給流程圖與類別圖共用。

## 6. 其他地方

- 「新增白板」多一張「類別圖」（說明「UML 類別、屬性、方法與關係」），面板裡的也一樣。試用版照舊沒有類型可選。
- 白板清單、最近觀看的縮圖：類別圖的示意圖（`BoardArt`）；白板卡的 icon 依類型畫。
- `/s/<id>` 與面板依類型 lazy 載入（`board-load.ts` 的 `loadClassDiagram`）。**打開類別圖不下載 Excalidraw、心智圖、流程圖的程式；首頁、白板清單、自由白板、心智圖、流程圖、訪客頁不下載類別圖的程式。**
- 匯出：`白板/<名稱>.md`：標題、一段 Mermaid（`classDiagram`，說明只留字）、「## 類別」清單（每個類別一項：名稱與種類，下面是成員、說明（提及照文章的規則），以及它往外的關係「繼承 → Element」）。`data.json` 的白板帶 `kind`。
- `think read`／`read_space`：
  - 類別：`{ kind: "node", id, name, of, members, note, color?, mentions }`。
  - 關係：`{ kind: "link", id, rel, from, to, label, fromEnd?, toEnd? }`。
  - `chart`：`{ kind: "chart", id, direction }`。
- 舊版的伺服器（回滾）讀到 `classes` 的白板時當成自由白板，存檔照舊被拒絕，不會壞掉資料。

## 7. 效能

`perf` 加一張 500 個元素的類別圖：約 200 個類別（每個 3–6 個成員，十分之一有說明與提及）、300 條關係（一半繼承與實作，其他四種分著）。要求和其他白板一樣：打開到畫好 1 秒內、平移（約 100% 與顯示全部）≥ 50fps、在小框裡打成員 ≤ 50ms；打開類別圖不下載別種圖的程式，別的頁面不下載類別圖的。排版要接近線性（單元測試量 500 個元素一次排版的時間）。

## 8. 不做

- AI 生成、connector 與 CLI 對類別圖的寫入（Task 7）。
- package、註解框、泛型的特別畫法、手動拖類別、拖線的頭尾、沒有箭頭的關聯、成員的一格一格編輯、下載成圖片。

## 9. 測試

- 單元：
  - `shared`：`class-diagram.ts`（資料的檢查、`classParts`／`classText`、`classDiagramOf`）、`class-members.ts`、`class-ops.ts`（加類別、子類別、連到、連到自己、刪除、反轉、種類、顏色、方向、兩端與中間的字、貼上接到已有的類別）、`class-mermaid.ts`（寫出、讀進來、看不懂的行、名稱的跳脫、兩種成員寫法）。
  - `server`：`checkClassSave`、`fitsBoard`、建立類別圖、錯放的 409／400、驗證、匯出、`[[` 候選。
  - `web`：`classdiagram/layout.ts`（層、父類別在上、關聯並排、繼承合線、跨層的虛擬點、連到自己、左到右、不重疊、500 個元素的時間）、方向鍵。
- e2e：新的情境 `classdiagram`，加上 `space-panel`、`privacy`、`perf`、`export`、`connector`；清單在討論串裡給 Paul 確認。
