# 心智圖的 AI 生成與 Claude connector（白板類型的 Task 2）

2026-11-26，Paul 的要求（[白板的類型](2026-11-26-board-types-design.md)第 7 題：每種圖在它的 PR 就一起支援白板裡的 AI 生成，以及 Claude connector；CLI 之後再補）。Task 1 時心智圖對 AI 生成、`add_to_space`、`update_card` 一律 409 `wrong_board_kind`，這次接上心智圖自己的做法。

## 1. 範圍

- 網站：心智圖也有「AI 生成」：同一個面板（`ai/AgentPanel.tsx`），請 AI 在這張心智圖加、改、搬、刪節點，例如「把這篇文章整理成心智圖」「把選取的分支再展開兩層」「把這幾個主分支換成英文」。直接改伺服器上的內容、可以「復原這次」，和自由白板一樣。
- Claude connector：建白板時可以選心智圖、讀出整棵樹、加分支、改節點（字、位置、顏色、收合、左右）。**沒有刪除**（connector 一律沒有刪除的工具）。
- 不做：CLI（`think read` 照舊列出節點）、試用版（沒有 AI、沒有 connector，也不能建心智圖）、AI 在別的地方建心智圖（文章的 AI 只改那篇文章）。

## 2. 共用的操作（shared）

- `web/src/mindmap/tree-ops.ts` 搬到 `shared/src/mind-ops.ts`（純函式：`addChild`、`addSibling`、`moveBranch`、`removeBranches`、`pasteOutline`、`setText`、`setColor`、`setFolded`、`setLayout`、`invert`…，含 Task 1 review 加的「key 太長時兄弟換新 key」），網頁的 `tree-ops.ts` 只是 re-export，行為不變。
- `shared/src/mind-draft.ts` 的 `MindDraft`（照 `SpaceDraft` 的做法）：拿讀到的節點，一次做好幾步，最後給一個 `SaveBatch`（每個節點帶讀到時的 `base`），一次 atomic 寫入。
  - `add(parent, nodes, { after? })`：`nodes` 是巢狀的 `{ text, ref?, children? }`（`children` 可以不給），掛在 `parent` 底下（`after` 是某個子節點的 id：放在它後面；`null` 放在最前面；沒給放最後）；`parent`、`after` 可以是這次前面加的 `ref`。一次最多 500 個（`MIND_ADD_MAX`，含子節點）。父節點收合著就打開（和網頁一樣）。字是空的、太長、`ref` 重複都是錯誤。
  - `update(id, version, { text?, parent?, after?, color?, folded?, layout? })`：改字（最多 `MIND_TEXT_MAX`，超過是錯誤，不截斷）、搬到別的節點底下或換順序（`moveBranch`：中心不能搬、不能搬到自己底下）、主分支的顏色（只有主分支；`null` 拿掉）、收合（沒有子節點的不能收）、中心的 `layout`（`"right"` 往右、`"balanced"` 左右）。`version` 不是伺服器現在的就整批不寫。
  - `remove(ids)`：連底下的分支一起刪；中心不能刪。
  - 錯誤是 `DraftError`（繁體中文、說哪一個不行），什麼都不寫。
- `shared/src/mind-reading.ts` 的 `describeMindMap(nodes, { full, from?, max? })`：AI 與 connector 讀到的樣子，一棵巢狀的樹：`{ id, version, text, truncated?, mentions?, color?, folded?, layout?, children? }`（沒有子節點的不寫 `children`），照畫的順序（子節點依 `order`）；收合的分支照樣列出（帶 `folded: true`）；字預設最多 200 字（`full` 給全文），提及照樣是 `[[id|名稱]]`。父節點不在或繞成圈的節點照畫的時候一樣掛在中心底下。`from` 只讀那個節點和它底下的；`max` 是最多列幾個（上面幾層先列），沒列出的節點在它上面那個寫 `more`（底下還有幾個），整棵樹寫 `omitted`。

## 3. AI 生成

### 3.1 伺服器

- `application/agent-tools/space-agent.ts` 的 `check` 讓心智圖過（流程圖等以後的類型照舊 `wrong_board_kind`）；`prepare` 依 `space.kind` 給心智圖自己的 system prompt 與工具（`agent-tools/mind-agent.ts`）：
  - `read_mindmap`：`{ full?, from? }`，整棵樹或一個分支（`describeMindMap`），加上 `selected`（使用者選取的節點）。最多 2,000 個節點，多的寫 `more`、`omitted`。
  - `add_nodes`：`{ parent, after?, nodes }`。
  - `update_nodes`：`{ changes: [{ id, version, text?, parent?, after?, color?, folded?, layout? }] }`（最多 200 個）。
  - `delete_nodes`：`{ ids }`。
  - 加上共用的 `site-tools.ts`（`search`、`lookup`、`read_other_article`、`read_other_space`）與網路搜尋；**沒有** `media-tools.ts`（節點不放圖）。
- 每次寫入是一個 `MindDraft` 的 batch、一次 `CanvasService.save`（atomic，版本不對「心智圖被改過，重讀」），寫之前的樣子照自由白板存進 `agent_changes`；寫入與「復原這次」的程式和自由白板共用（從 `space-agent.ts` 抽出來，`agent-tools/board-writes.ts`）。`delete_nodes` 用這則訊息讀到的版本：AI 讀過之後有人改過的節點不刪（衝突）。
- 「復原這次」只放回之後沒人改過的節點；AI 加的節點底下有留下來的節點（之後有人加在它底下的，或 AI 加的、之後有人改過的）時，它和它上面的都留著（`mind-agent.ts` 的 `keepUnderNew`），不會變成孤兒。
- 對話串的每次寫入（`AgentChangeView`）多帶 `added`（這次新加的 id），網頁用它選取新節點。
- 送出時帶 `selected`（選取的節點 id），像自由白板一樣在訊息前面放 `<selected>`（id、字、version）；沒有 `view`（心智圖自己排版，AI 不管位置）。
- System prompt 說：這是心智圖（一棵樹，中心是主題）、一定用工具改、先 `read_mindmap`、節點的字要短（一個概念一個節點，長的拆成子節點）、可以寫提及（id 用 search 找）、選取的節點通常是指示的對象、只是問問題就只回答。

### 3.2 網頁

- 入口：桌機是心智圖工具列的「✨ AI 生成」；手機在標題的 ⋯ 選單。面板和自由白板一樣（桌機在右邊、手機是底部抽屜），只在打開時載入。
- 送出前先存好這裡沒存的（含正在打的字）。選取的節點一起送，面板下面寫「會一起送出選取的 N 個節點」。
- AI 寫入時（`use-agent` 的 `onWrote`）：讀一次元素（`pull`，和別處改過一樣合併；AI 寫的不算衝突，除非這裡也改了同一個節點），打開新節點上面收合的分支（這次而已），選取新加的（沒有就選改了的）並捲到看得到（`MindMapView` 的 `reveal`）；正在打字的節點不動。面板關著時跳「AI 加了 N 個節點」與「復原」「看對話」。「看改了哪裡」選取那些節點並移到中間。別的分頁或裝置送的訊息：`revision` 變了時先問一次對話串（`recheck`），一樣跳提示。
- 面板蓋住的地方（桌機右邊、手機下半）不算畫面：捲到看得到、移到中間、顯示全部都在剩下的地方（`MindMapView` 的 `cover`），面板打開時選取的節點（沒有就是中心）移出來。
- 修好 Task 1 的一個誤報：別處刪掉、這裡讀進來的節點，被別處放回來（例如「復原這次」）時，不再說「有 N 個節點在別的地方改過」；還沒送出的刪除算「沒存」（`element-queue.ts` 的 `isUnsaved`）。
- AI 跑著時照樣能編輯（和自由白板一樣不鎖）。

## 4. Claude connector

- `create_space` 多一個 `kind`（`"mindmap"`；沒給是自由白板），心智圖的中心主題是白板名稱。
- `read_space` 讀心智圖時回 `{ space（帶 kind）, url, revision, root }`（`describeMindMap`），自由白板照舊。
- 新的寫入工具（只有可寫的連線）：
  - `add_to_mindmap`：`{ space, parent, after?, nodes }`，回傳每個新節點的 id（`ref` 對到 id）。
  - `update_mindmap`：`{ space, changes: [...] }`（同 `update_nodes`），版本不對就衝突、什麼都不寫。
- `add_to_space`、`update_card` 對心智圖照舊拒絕，訊息改成「這是心智圖，請用 add_to_mindmap／update_mindmap」；`add_to_mindmap`、`update_mindmap` 對自由白板也拒絕並指到 `add_to_space`、`update_card`。
- 說明文件 `docs/connector.md` 加一段。

## 5. 隱私與效能

- AI 與 connector 只有擁有者（照舊）：訪客打 `/api/spaces/<心智圖>/ai*` 是同一個 401。
- 打開心智圖不下載 AI 生成的面板（打開才載入）；首頁、自由白板、訪客頁照舊不下載心智圖的程式。

## 6. e2e

- 新情境 `agent-mindmap`（假 AI，見 `web/e2e/fake-agent.ts`）：加一棵分支（不用重新整理就出現、新的被選取、伺服器上的大綱對）；選取的節點一起送出；改字、搬分支、改顏色、刪分支；面板關著時的提示與「復原」；「復原這次」；AI 讀了之後這裡又改了（重讀、什麼都沒寫）；手機從 ⋯ 打開。
- `connector`：建心智圖、`read_space` 的樹、`add_to_mindmap`、`update_mindmap`（含版本衝突）、只讀的連線被拒絕、`add_to_space` 的新訊息。
- `privacy`：訪客打心智圖的 AI API 是同一個 401。
- `perf`：打開心智圖不下載 AI 生成的面板。
