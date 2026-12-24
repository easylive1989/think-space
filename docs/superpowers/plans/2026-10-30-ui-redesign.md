# 介面改版（左側功能列）：實作計畫

設計：[2026-10-30-ui-redesign-design.md](../specs/2026-10-30-ui-redesign-design.md)。每個 Task 都先寫會失敗的測試、看它失敗、再實作；每個 Task 結束時 `npm test` 與 `npm run typecheck --workspaces --if-present` 要全綠，並跑那個 Task 相關的 e2e 情境，加上 `perf` 與 `privacy`。

每個 Task 各開一個 PR，開之前請獨立的 reviewer 審過；做完截桌機與手機的圖放 project files 的 `ui-redesign/after/`。Paul 看過、說可以才合併（合併到 `main` 會自動部署）。Task 1 到 9 不需要新的導覽，照順序先上線。

## Task 1：名詞與搜尋文字統一（#15–#18）
- `shared/src/markdown-text.ts` 的 `markdownAsText`：每一行拿掉標題的 `#`、引用的 `>`、清單的 `-` `*` `+` `1.`（與核取方塊 `[ ]`）；分隔線、程式碼區塊的 ```` ``` ````、表格的分隔列整行拿掉，表格列只留儲存格的字。行內：連結與圖片只留文字，拿掉粗體、斜體、刪除線的符號與反引號，反斜線跳脫還原，`&amp;` `&lt;` `&gt;` 這類實體還原（TipTap 存 markdown 時會把 `&` `<` `>` 寫成實體）。行內程式碼裡的字照原樣；字中間的 `_`（`snake_case`）不動。不用 lookbehind（舊版 Safari 不支援，整個 bundle 會載入失敗）。
- `elementLabel`：`markdown` 種類先經過 `markdownAsText`。Notion 元素頁面的 Name 也一起變乾淨（元素的 Name 不會讀回來，重建不受影響）。
- `server/src/search/search.ts`：文字卡與文章的摘要先經過 `markdownAsText`（文章要在把換行換成空白之前，才認得出每行開頭的符號；只轉到第一個命中之後一點，長文章才不會卡住伺服器）；顯示的字裡沒有命中（只在連結網址裡）時，摘要改用原文。
- 閱讀區的大綱（`web/src/reader/outline.ts`）用同一套：`markdownHeadings` 找標題（和文章檢視畫出來的標題一一對應，`## C#` 的 `#` 留著），`inlineMarkdownAsText` 讀標題的字，`&amp;`、連結不再露出來。
- 介面文字：畫布關聯面板的「提到」「被提到」「箭頭」；閱讀區右側分頁的「被提到」「提到」；space 的被提到清單改成「提到這個 space 的卡片與文章」（#18）；空清單的說明用「提到」。
- 搜尋框：擁有者在頁首、搜尋對話框、搜尋頁都是「搜尋 space、卡片與文章…」，訪客都是「搜尋 space 與卡片…」（訪客的搜尋在 Task 2 拿掉）。
- `CLAUDE.md` 閱讀區的「反向連結／出去的連結」跟著改名。
- 測試：`shared/test/markdown-text.test.ts`（TipTap、文章匯入、CLI 寫的 markdown；極端輸入要線性時間）、`shared/test/no-lookbehind.test.ts`；`web/test/markdown-text.test.ts`（和 marked 畫出來的字比對，含固定 seed 的隨機 TipTap 文件）；`web/test/outline.test.ts`（和 marked 畫出來的標題比對）；`server/test/links.test.ts` 的 `elementLabel`；server 的搜尋摘要與被提到的標籤；web 的 `relations-panel`、`space-mentions-panel`、`reader`、`search-dialog`、`search-page`；e2e `mentions`、`reader`、`search` 改用新的名字。

## Task 2：訪客只看得到分享給他的畫布（設計第 8 節）
- HTTP：`GET /api/spaces`、`GET /api/groups`、`GET /api/search`、`GET /api/spaces/<id>/mentioned-by`、`GET /api/elements/<id>/relations` 加上 `requireOwner`，訪客一律同一個 401 `unauthorized`（公開、隱藏、不存在的 id 都一樣）。
- 開畫布（`GET /api/spaces/<id>/elements`，含 `?shared=1`）：訪客的 `sharedCards` 永遠是 `{}`。規則寫在 `domain/shared-card.ts`，和 `elementSeenBy`、`revisionsSeenBy` 放一起。
- `relations.ts` 的 `toOk`：訪客的摘要不帶 `placements`；只有提到的副本已刪除、由另一個副本代替時，帶那一個副本（`openTarget` 才打得開，它的 space 已經寫在 `spaceId`）。
- web：訪客打開 `/` 與 `/search` 時是 `VisitorLanding`（圖示、「這裡的內容要用分享的連結打開」、登入），不打任何 API。畫布對訪客不顯示 ←、搜尋、被提到、關聯，⌘K 也不開搜尋；卡片裡的提及照樣能點。
- 確認 CLI（帶 token，是擁有者）與 `skills/` 沒有以訪客身分用到這些 API。
- `CLAUDE.md` 的隱私、group、共用卡片說明跟著改（「訪客的 `GET /api/groups` 只有含公開 space 的 group」等）。
- 測試：server HTTP（訪客 401、擁有者照舊）、`shared-cards-read`（訪客的 `sharedCards`、`placements`）、domain（`sharedCards` 的隱私規則）；web 單元（訪客的首頁與搜尋頁不打 API、畫布沒有那些按鈕）；e2e `visitor`（拿掉首頁列表與搜尋的情境，改成檢查看不到，提及公開 space 仍可點過去）、`privacy`（訪客打上面那些 API 一律 401、`sharedCards` 是空的、lookup 不列其他副本）、`perf`（訪客打開畫布和擁有者一樣快）。

## Task 3：拿掉卡片上的 ↗（#10）
- Excalidraw 0.18.1 的 dev 與 prod 兩個 build：iframe 類元素（我們的卡片與嵌入都是）不畫連結圖示，也不留看不見的點擊區與滑過時的游標（找出判斷是否點到連結圖示的函式，一起改）。
- 做法：patch-package，或 `postinstall` 跑一個小腳本做精確的字串替換、找不到要改的地方就失敗。prod 版是壓縮過的長行，patch 檔可能很大，先看再決定。安裝時只在有 web 的地方套用；Dockerfile 要在 `npm ci` 之前複製需要的檔案；本機、CI、VPS 上的 build 都要套用到。
- `docs/backlog.md`：記下升級 Excalidraw 時要重新檢查這個 patch 與 Task 7 的面板。
- 測試：檢查已安裝的 Excalidraw 已經套用（版本不是 0.18.1 或找不到要改的地方就失敗）；e2e `canvas`：卡片與嵌入的右上角沒有圖示，點那裡不會開連結；`bash deploy/test-image.sh`（需要 Docker，環境沒有的話在 PR 註明）。

## Task 4：畫布標題列（#2、#5、#9）
- `CanvasTitle`（左上）：`group › space 名稱 ⌄`。選單：編輯 space…（打開首頁用的 `EditSpaceDialog`，改完畫布上的名稱與公開狀態跟著變）、複製連結、顯示全部。
- 公開或隱藏的標記（眼睛／鎖），點了也打開編輯 space。
- 存檔狀態短字：`save-status.ts` 加短的文字（「已存」），完整的 `describeSaveState` 放在 `title`。
- ← 先留著（Task 10 有了功能列再拿掉桌機的）；「關聯」按鈕先留著（Task 5 換成資訊面板）。訪客照 Task 2，只有名稱與顯示全部。
- 測試：web 單元（標題、選單、短字）；e2e `canvas`（從畫布改名、改公開或隱藏、複製連結）、`visitor`。

## Task 5：資訊面板（#8、#18）
- `InfoPanel` 取代 `RelationsPanel`、`SpaceMentionsPanel`、`SharedCardPanel`：分頁「這張卡」（被提到、提到、箭頭、共用，各標數量；解除共用只有擁有者、照舊先確認；沒選卡時提示）與「這個 space」（被提到）。
- 右上角「資訊」按鈕取代「被提到」按鈕；「關聯」按鈕與卡片上的「共 N 個 space」打開它的對應段落。
- 只在打開時載入，存檔後重抓（和現在一樣）。
- 測試：web 單元（分頁、數量、提示、解除共用的確認）；e2e `mentions`、`shared-cards`、`visitor`（訪客沒有資訊面板）。

## Task 6：卡片列移到下方（#7、#9）
- 用 Excalidraw 的 `<Footer>`：小字「卡片」，接著便利貼、文字卡、矩形框、圓形框、文字、嵌入（圖示加文字），分隔線後「其他 space 的卡」（打開搜尋對話框，結果的「加到這個 space」放進來）。拿掉上方那排工具裡新增卡片的按鈕。
- 先看 Excalidraw 手機版把 `<Footer>` 放在哪裡；不合適的話手機先維持現在的樣子，Task 12 再收進「＋」。
- 測試：web 單元（`canvas-toolbar`）；e2e `toolbar`、`canvas`、`embeds`、`shared-cards`（從「其他 space 的卡」放卡）。

## Task 7：選取卡片只剩一個面板（#6）
- 先做小實驗：用 React portal 放進 `.App-menu__left .panelColumn`，確認 Excalidraw 重畫後還在、位置穩定、鍵盤操作正常。結果寫在 PR 裡。
- 可行的話：卡片設定（字級、對齊、顏色、關聯；圖片與嵌入的標題欄位）放在面板最上面；選取的全是卡片時，用 `ts-card-selected` 的 CSS 收起「背景」「填滿」，「筆畫」「筆跡寬度」「筆畫樣式」「線條風格」「邊緣」收進預設收合的「外框」。不可行的話：在同一個位置放我們自己的面板。
- 拿掉右上那排卡片設定。
- 測試：web 單元；e2e `toolbar`（只有一個面板、外框收合與展開、改字級與對齊）、`text-color`、`perf`（選取卡片時的打字延遲）。

## Task 8：閱讀區：目錄與文章頂端（#12、#13）
- 目錄：線條圖示；三個新增按鈕合成「＋ 新增 ⌄」（筆記、資料夾、存網址）。收件匣先留在目錄裡（Task 10 搬到功能列）。
- 文章頂端：左邊資料夾路徑，右邊「編輯」與 ⋯（移到資料夾…、複製連結、刪除，刪除照舊要確認）；標題下一行：種類、更新於、被 N 個地方提到（點了打開右側的被提到）；右側分頁加數量。
- 測試：web 單元（`reader`、`folder-tree`）；e2e `reader`。

## Task 9：收件匣：每篇兩個按鈕（#14）
- 每篇：標題連到原文（新分頁，旁邊 ↗ 小圖示）、訂閱名稱與日期、摘要，右邊「存成文章」「略過」；拿掉「原文」按鈕。上方加「只放 30 天內的文章」的說明。
- 測試：web 單元；e2e `reader` 的收件匣段落。

## Task 10：左側功能列與各區側欄（#1、#2、#4）
- `AppRibbon`（≥ 768px、只有擁有者）：圖示、Space、閱讀、收件匣（未讀數）、搜尋、「＋」新增選單、頭像選單。頁首的閱讀、登出與搜尋框拿掉。
- 側欄：Space（最近、group 與數量、新增 group）、閱讀（目錄）、收件匣（全部、每個訂閱與未讀數、訂閱網站或 RSS、管理訂閱）；不到 1024px 收起。
- 收件匣成為 `/inbox`、`/inbox/<訂閱 id>`；`/read/inbox` 轉過去；目錄裡的收件匣拿掉。
- 畫布：功能列在左邊，桌機拿掉 ←。
- 未讀數：頁面畫好之後才抓；`visibilitychange` 與收件匣存或略過之後重抓。
- 測試：web 單元（目前區域、未讀數加總、側欄收合）；e2e 全部情境（入口變了，`reader`、`search`、`groups`、`canvas` 都要跟著改）、`perf`。

## Task 11：首頁「最近」與封面（#3）
- 「最近」：space 與文章依 `updatedAt` 混在一起最多 6 格，收件匣有未讀時多一格；只有擁有者。
- 封面：相對時間（「10 分鐘前更新」）；「編輯」收進封面右上角的 ⋯。
- 測試：web 單元（最近的排序與上限、相對時間）；e2e `spaces`、`groups`。

## Task 12：手機（#11、#19）
- 底部分頁列（只有擁有者，畫布不顯示）；每頁一行頁首；首頁的最近可以左右滑、group 標籤、封面一排三本；文章頂端一條列；收件匣上方的訂閱標籤；畫布的卡片列收進右下角的「＋」、← 回首頁。
- 測試：e2e 各情境的手機段落（375 寬），`perf`。
