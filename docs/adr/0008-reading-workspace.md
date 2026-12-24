# 0008. 文件（閱讀區）：資料夾與文章

- 狀態：採用
- 日期：2026-10-29
- 相關：設計文件 [2026-10-29-reading-workspace-design.md](../superpowers/specs/2026-10-29-reading-workspace-design.md)（[#29](https://github.com/easylive1989/think-space/pull/29)，2026-10-29）

## 背景

除了白板，還要一個像 Obsidian 的地方放文章與筆記，並能和白板互相提及。

## 決定與做法

- 資料夾（`folders`，無限巢狀，`parent_id`）與文章（`articles`：標題、markdown 內文、`source_url`、`version`）。筆記就是沒有 `source_url` 的文章；沒有資料夾的文章是「未分類」。資料夾要清空才能刪。

- 只有擁有者能用：訪客打 `/api/folders*`、`/api/articles*` 都是同一個 401；`lookup` 對訪客也是 401；搜尋只替擁有者查文章（`SearchResult.articles`）。

- 編輯帶 `base` 版本（不對回 409 `conflict`）；只搬資料夾不檢查版本、不改 `version` 與 `updatedAt`。

- 文章的提及寫進 `element_links`（from_id 是文章 id），搜尋索引寫進 `search_docs`（標題＋內文）。提及摘要的 `kind` 為 `"article"`，帶 `folderPath`。

- 畫面：`/read`、`/read/<id>`（`web/src/reader/`，lazy 載入）：左目錄樹（拖曳搬移，或用文章、資料夾的 ⋯「移到資料夾…」（2026-11-11，開發者的要求，給不能拖的手機；`MoveDialog`，資料夾不列自己與底下的，`folder-tree.ts` 的 `moveChoices`；2026-12-01 依開發者的要求（選了方案 A）改成可以搜尋：原生 `<dialog>`，搜尋框（`role="combobox"`）下面列出每個資料夾的完整路徑，打字即時篩選（空白分開的每個字都要在路徑裡，NFKC、不分大小寫，符合的字標藍：`choiceWords`、`matchesWords`、`markedParts`），沒打字時最上面是這台裝置「最近移過去的」三個（localStorage `think.reader.recentFolders`，`reader/recent-folders.ts`）；目前所在的標「目前位置」、不能選；↑↓ 選、Enter 或點一下就移過去，Esc 先清掉搜尋再關掉；手機是底部抽屜）；「新增」旁的重新整理按鈕與切回這個分頁時重抓目錄，擴充功能剛剪的文章才會出現）、中閱讀檢視／編輯（TipTap，自動存檔）、右「被提到」「提到」「畫線」「大綱」（2026-11-14，開發者的要求：桌機上分頁旁的「收合側欄」把右欄收起、文章變寬，標題下的「被 N 個地方提到」也會打開；收合與否存在這台裝置的 localStorage（`reader/side-fold.ts`）；較窄的螢幕與手機右欄本來就是抽屜，同一個按鈕關掉抽屜。e2e 在 `reader`）。各欄的開關放在它那一側（2026-11-14，開發者選的方案 A，設計在 Claude Design）：文章工具列（`ArticleTop.tsx`）最左邊是「目錄」icon（目錄不在旁邊時才有），目錄頂端有「收合目錄」；最右邊一條線後面是「被提到、畫線與大綱」與「白板」兩個 icon（`.layout-toggle`，開著的是淡藍）。ribbon 的「閱讀」照舊也能開關目錄。側欄的寬度（2026-11-16，開發者的要求）：桌機（ribbon 旁、≥ 1024px）的目錄樹、收件匣的訂閱欄、白板清單的 group 目錄右邊緣可以左右拖（`shell/SideDivider.tsx`；← → 一次 16px、按兩下回到 240px），180–480px、至少留 560px 給頁面，三頁共用一個寬度，存在這台裝置的 localStorage（`shell/side-width.ts` 的 `think.sideWidth`，CSS 變數 `--side-width` → `--side-col`）；較窄的螢幕與手機不變。文章右邊的「被提到、大綱」欄與 AI 生成的面板（2026-11-27，開發者的要求；2026-11-29 起這兩張卡與白板面板的圓角是 `--radius-xl` 16px，文章的紙是 `--radius-page` 28px）也一樣：左邊緣可以拖（`shell/EdgeDivider.tsx`、`shell/edge-width.ts`；← → 一次 16px、按兩下恢復），文章至少留 480px；「被提到、大綱」220–560px（預設 280，`think.readerSideWidth` → `--reader-side-width`，只在 ≥ 1101px），AI 面板 320–800px（預設 400，`think.agentWidth` → `--agent-width`，只在 ≥ 761px、只有文章頁，白板上的不變），各自存在這台裝置。e2e 在 `reader`。目錄樹的排序（2026-11-17，開發者的要求）：資料夾一律排在文章前面，子資料夾照名稱；頂層資料夾照擁有者設的順序（2026-11-18，開發者的要求：頂層資料夾 ⋯ 的「往上移」「往下移」，第一個沒有往上、最後一個沒有往下；「未分類」固定在最上面；存在伺服器 `folders.position`（schema v43，升級時照名稱編號），`PUT /api/folders/order`（`{ ids }`，必須剛好是目前的頂層資料夾，不然 409 `folder_order_changed`、什麼都不改；不改 `updatedAt`；只有擁有者，訪客同一個 401）；新建或搬到頂層的資料夾排最後；規則在 `domain/folder.ts` 的 `orderTopFolders`、`nextTopPosition`，畫面在 `folder-tree.ts` 的 `topOrderMoving`；設計見 [docs/superpowers/specs/2026-11-18-folder-order-design.md](../superpowers/specs/2026-11-18-folder-order-design.md)）；文章預設依建立日期新到舊，目錄頂端「新增」旁的排序選單（`FolderTree.tsx` 的 `.tree-order`，規則在 `folder-tree.ts` 的 `ArticleOrder`）可換成「最近修改」（`updatedAt` 新到舊）或「名稱」（筆畫），選單下半是方向（2026-11-21，開發者的要求：日期是「新到舊」「舊到新」，名稱是「A 到 Z」「Z 到 A」；換排序方式時回到新到舊或 A 到 Z；整個比較反過來，`buildTree` 的 `reversed`），按鈕的名稱寫「文章排序：名稱，Z 到 A」；都存在這台裝置的 localStorage（`reader/article-order.ts` 的 `think.reader.articleOrder`、`think.reader.articleOrderReversed`）；同一個時間的照名稱。e2e 在 `reader`。目錄樹的頂層資料夾（含「未分類」）名稱粗體，展開的資料夾底下有一條淡灰的縮排導引線（2026-11-14，開發者選的，`styles.css` 的 `.tree-top`、`--guide`；2026-11-18 的 C 版外觀：目錄在灰色的殼上，頂層資料夾各是一張白卡，和全站卡片同一個圓角與陰影，開發者選的）。

- 打開 `/read`（沒有指定文章，含導覽列的「閱讀」）直接開這台裝置上次讀的文章（2026-11-19，開發者的要求，取代「從目錄選一篇文章」的空白頁）：記在 localStorage（`reader/last-article.ts` 的 `think.reader.lastArticle`），刪掉了或沒有紀錄就開目錄樹的第一篇（「未分類」在最上面，照目前的排序；`firstArticle`），一篇文章都沒有才顯示空白頁與「新增筆記」；用 `replace` 轉址，上一頁不會回到 `/read`。e2e 在 `reader`。

- 文章字級：在設定頁調（80–200%，和 EPUB 同一組級距；閱讀頁沒有 Aa），調 `.reader-main` 的 `--article-scale`，`.article-body` 的字、標題、程式碼跟著縮放；存在這台裝置的 localStorage（`reader/article-look.ts`，和 EPUB 的分開）。

- 文章裡的畫線與「送到 space」見下方「畫線」。2026-10-31 以前「送到 space」建的是一般便利貼（引文＋`— [[文章 id|標題]]`），那些便利貼留著不動。

- 設計見 [docs/superpowers/specs/2026-10-29-reading-workspace-design.md](../superpowers/specs/2026-10-29-reading-workspace-design.md)。
