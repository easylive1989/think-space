# 0017. 閱讀時旁邊的面板（白板與文章）

- 狀態：採用
- 日期：2026-11-03
- 相關：設計文件 [2026-11-03-reading-space-panel-design.md](../superpowers/specs/2026-11-03-reading-space-panel-design.md)（[`3b44ea81`](https://github.com/easylive1989/think-space/commit/3b44ea81)，2026-11-03）

## 背景

邊讀邊整理：讀文章或書時在旁邊開白板，選字直接送上去。

## 決定與做法

- 閱讀時的 space 面板（2026-11-03）：文章工具列、電子書工具列的「Space」打開右側面板（只在視窗 ≥ 1101px，`space-panel/use-space-panel.ts` 的 `PANEL_SCREEN`；手機沒有），回到上次開的 space（第一次是清單），選了就是完整的畫布（`pages/CanvasPage.tsx` 的 `SpaceCanvas` 帶 `panel`：`.canvas-page.in-panel`、沒有 ←、不搶側邊欄的「搜尋」、工具列直排）或心智圖（見「白板的類型與心智圖」）。面板只在打開時 lazy 載入（`space-panel/PanelSlot.tsx`），Excalidraw 只在面板開自由白板時載入。
  - 面板也能開另一篇文章（2026-11-29，開發者的要求）：按鈕叫「在旁邊打開」（文章工具列的 icon、電子書工具列），面板叫「旁邊的面板」。面板裡的 markdown 文章可以編輯（2026-12-11，開發者的要求；以前只能讀）：`space-panel/PanelArticle.tsx` 右上角的「編輯」換成同一個 `ArticleEditor`，存檔規則和文件頁一樣（「完成」、⌘S、換篇或收起面板時存，這台裝置的草稿照 `reader/DraftOffer.tsx` 提示），沒有 AI 生成、畫線；HTML 與 PDF 文章只能讀；不存在或在收件匣的寫「找不到這篇文章」；裡面的提及照 `panelArticleRoute`：文章（不帶 `at`）與白板在面板裡開，書、畫線、搜尋在左邊。「在新分頁開」是 `/read/<id>`。開著哪篇記在 `sessionStorage` 的 `think.spacePanel`（`articleId`），上次開的記在 `think.spacePanelLast`（文章寫成 `article:<id>`，`readLastOpened`、`saveLastOpened`）。面板開文章時沒有 `control`，所以「送到白板」照舊跳對話框；**面板開文章不下載 Excalidraw**。e2e 在 `space-panel`。
  - 清單（2026-11-29 重新設計，開發者的要求：面板裡不新增白板、要能搜尋）：`SpacePanel.tsx` 的 `PanelPicker`，上面是搜尋框（「搜尋白板與文章」，打開就 focus；比對名稱與文章的資料夾路徑，NFKC、不分大小寫、空白分開的每個字都要符合；Enter 打開第一筆、Esc 先清字再關掉）與「全部｜白板｜文章」（`.segmented` 的 tab），下面白板與文章混在一起照最近修改新到舊，每列是圖示、名稱與一行灰字（種類 · 資料夾 · 多久前），左邊正在讀的那篇是灰的「正在讀」、不能選。**面板裡沒有「新增白板」**。什麼都沒開時清單佔滿面板；開著時點 top bar 的名稱（「換白板或文章」）在面板上蓋一層同一份清單（目前開著的標 `aria-current`），底下的白板不卸載，沒存的內容不會掉。名稱只在面板的 top bar：面板裡的白板（五種）標題只剩「白板選單」⋯（`CanvasTitle` 的 `compact`；編輯白板、複製連結、顯示全部）。
  - 開著與哪個 space 存在 `sessionStorage`（`think.spacePanel`，同一個分頁換文章、換書、重新整理都在）；上次開的 space 存在 localStorage（`think.spacePanelLast`，2026-11-03 開發者改成要記住，跨分頁、跨天），寬度存在 localStorage（`think.spacePanelWidth`，預設 520，拖曳分隔線，限制 360 到視窗寬 − 480，`panel-state.ts`）。
  - 面板的 top bar（2026-11-14 重新設計）：左邊是白板或文章的名稱，點了打開上面說的清單，右邊是「在新分頁開」與「收起白板」兩個 icon。面板裡開東西走 `panelRoute`：space 或卡片換成面板的 space（選取那張卡），文章、書、畫線在左邊開，搜尋打開搜尋框。「重新整理」只重開面板的畫布。
  - 面板開著時：閱讀區的目錄自動收起（關掉後恢復），右欄（被提到、畫線、大綱）與書的目錄、畫線、被提到蓋在面板上；選字的「送到 space」直接放進面板的 space（黃色，`sendToPanel` → 畫布的 `placeHighlight`），面板沒有畫布時照舊跳對話框。EPUB 的翻頁鍵不吃面板裡的按鍵。
  - 設計見 [docs/superpowers/specs/2026-11-03-reading-space-panel-design.md](../superpowers/specs/2026-11-03-reading-space-panel-design.md)。e2e：`npm run e2e -w web -- space-panel`。
