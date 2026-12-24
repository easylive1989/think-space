# 閱讀時的白板面板打開心智圖（白板類型的 Task 3）

2026-11-26，Paul 的要求（[白板的類型](2026-11-26-board-types-design.md)第 6 題，Paul 選 C「面板能開，不加入口」）：文章、電子書旁邊的白板面板（[閱讀時的 space 面板](2026-11-03-reading-space-panel-design.md)）也能打開心智圖，邊讀邊在心智圖上整理。「送到白板」與白板裡的「加到這個白板」照舊只給自由白板：心智圖的節點不是卡片，畫線、文章卡、白板卡都放不上去。

## 1. 範圍

- 面板的白板清單（「選一個白板」與名稱的「換白板」選單）列出心智圖，名稱後面灰字寫「心智圖」；點了在面板裡打開心智圖的編輯器，能看、能改，和 `/s/<id>` 一樣存檔、合併別處的修改、復原重做、AI 生成。
- 在面板裡點到心智圖（自由白板上的提及、搜尋結果、面板裡的連結）在面板裡打開，不再換到心智圖的整頁；`?focus` 的節點照樣選取並展開它上面收合的分支。
- 面板的「新增白板」也能選類型（和白板清單的「新增白板」同一個對話框，記住這台裝置上次選的）。試用版照舊只有自由白板（試用版沒有心智圖）。
- 不做：「送到白板」放進心智圖（面板開著心智圖時，「送到白板」照舊跳對話框，只列自由白板）、心智圖裡的「加到這個白板」、手機（手機本來就沒有面板）。

## 2. 面板（`web/src/space-panel/`）

- `panel-state.ts`：
  - `panelRoute`：白板（或白板裡的一個元素）一律在面板裡開，不管類型（Task 1 把已知是心智圖的送到整頁，這次拿掉）。
  - `orderForPicker`：列出所有類型，照 `editedAt` 新到舊。
- `SpacePanel.tsx` 不再直接 import `pages/CanvasPage`（會帶進 Excalidraw）：選了白板之後先讀元素（和 `/s/<id>` 共用 `pages/board-load.ts` 的 `useBoardLoad`，從 `SpaceRoute.tsx` 抽出來；讀到的類型記進 `board-kinds.ts`，已經知道類型時同時先載入那個編輯器），再依 `space.kind` lazy 載入自由白板（`SpaceCanvas`）或心智圖（`MindMapPage`），把讀好的資料交給它。**面板開心智圖不下載 Excalidraw**；面板開自由白板不下載心智圖的程式。
  - 找不到：「找不到這個白板，可能已經刪除。」（和現在一樣）；以後的類型（流程圖等）還沒有編輯器時說「只能在自己的頁面打開」與「在新分頁開」（不為了這一行字載入任何編輯器）。
  - 清單與選單裡心智圖的名稱後面是灰字「心智圖」（`.kind-hint`；`ui/Menu.tsx` 的 `MenuItem` 多一個 `hint`，畫在名稱後面），讀出來是「名稱（心智圖）」。
  - `SpacePicker` 的 `NewSpaceDialog` 拿掉 `freeOnly`。
- 型別搬到 `space-panel/board-panel.ts`：`CanvasPanel` 改名 `BoardPanel`（`go`、`focus?`、`reload`、`control`），`PanelCanvasControl` 改名 `PanelBoardControl`，`placeHighlight` 變成可以沒有（心智圖沒有）：`use-space-panel.ts` 的 `sendToPanel` 在面板的白板沒有 `placeHighlight` 時回 `null`，閱讀器就跳「送到白板」對話框。
- `SpaceCanvas` 只收讀好的資料（`data`，不再自己讀；`/s/<id>` 與面板都先讀好了）。

## 3. 心智圖在面板裡（`MindMapPage` 的 `panel`）

照自由白板在面板裡的做法（`CanvasPage.tsx` 的 `panel`）：

- 外框加 `in-panel`（`.app .canvas-page.in-panel` 已經是 `position: absolute; inset: 0`）。
- 沒有 ←、沒有同步燈（面板的 header 已經有名稱；同步燈在導覽列）。
- 不搶導覽列的「搜尋」（`onSearchRequest`：那是旁邊頁面的）；心智圖自己標題列的搜尋照舊，結果經過 `panel.go`：別的白板在面板裡開，文章、書在左邊開。
- 節點裡的提及、資訊面板（被提到）打開的東西也經過 `panel.go`（先存好沒存的，和自由白板一樣）。
- 一開始選取的節點來自 `panel.focus`，不讀也不改網址（網址是旁邊的文章或書的）。
- `panel.control.current` 給 `{ ready, mayLeave }`（沒有 `placeHighlight`）：面板換白板、收起來之前先存好、有被別處改掉的修改時先問（和整頁離開一樣）。
- 離開頁面的檢查（`setLeaveGuard`）、關分頁前送出、`beforeunload` 照舊（自由白板在面板裡也是這樣）。
- 版面：面板窄（最小 360px、預設 520px），標題列與工具列分成兩排（工具列在下面，放不下就換行）；資訊面板、提示（`.mind-notice`）、AI 生成的面板與它的提示從工具列下面開始（量標題列與工具列的高度，寫成 `--mind-head-bottom`）。
- AI 生成：面板寬度小於 730px（和 Excalidraw 在面板裡換成手機版面同一個寬度）時是底部抽屜，寬一點是右邊的面板；新節點照舊移出被蓋住的地方（`cover`）。寬度由心智圖自己的外框量（`ResizeObserver`），不是視窗。

## 4. 其他

- 「送到白板」（`reader/SendToSpaceDialog.tsx`）與卡片牆照舊只列自由白板；心智圖裡的全域搜尋照舊沒有「加到這個白板」。
- CLAUDE.md 的「白板面板…只列自由白板」改成「白板面板能開心智圖；送到白板、卡片牆只列自由白板」。

## 5. 測試

- 單元測試：
  - `space-panel-state.test.ts`：`panelRoute` 心智圖在面板裡開（帶 `elementId`）；`orderForPicker` 列出心智圖、照 `editedAt`。
  - `space-panel.test.tsx`：選了白板先讀元素、依類型畫自由白板或心智圖（兩個都 mock）、心智圖寫「心智圖」、找不到、以後的類型、新增白板能選類型。
  - `space-panel-hook.test.tsx`：面板的白板沒有 `placeHighlight` 時 `sendToPanel` 回 `null`。
  - `board-load`：讀到的類型記下來、404 是 `notfound`。
- e2e（`space-panel` 加幾步，給 Paul 確認的清單在 thread 裡）。
