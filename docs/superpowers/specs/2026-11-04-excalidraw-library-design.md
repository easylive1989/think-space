# Space 的 Excalidraw 素材庫

2026-11-04，Paul：「我要如何在 space 中使用這些 library」（附 libraries.excalidraw.com 的截圖）。

原本畫布有 Excalidraw 的素材庫面板，拖 `.excalidrawlib` 進來也匯入得了，但只放在記憶體裡：重新整理、換 space 就不見；libraries.excalidraw.com 的「Add to Excalidraw」帶著 `#addLibrary=…` 回來也沒有人讀。討論後的決定：

- 素材庫存在伺服器，全站一份，所有 space、所有裝置共用（Paul 選的）。
- 同步到 Notion，SQLite 重建時一起還原（Paul 選的）。
- 只有擁有者能用；訪客的畫布本來就是檢視模式，沒有素材庫面板。
- 素材拖到畫布後就是 Excalidraw 原生元素，和現在一樣不進搜尋。
- 素材裡的圖片元素（很少見）不處理：`.excalidrawlib` 本來就不帶圖檔，在 excalidraw.com 也是壞圖。

## 資料

- 新表 `excalidraw_library`（schema v24）：一列（`id` 固定是 `library`），`items`（素材的 JSON 陣列，照 Excalidraw 給的存）、`version`、`updated_at`。
- domain：`domain/library.ts`：`LIBRARY_MAX_BYTES`（5,000,000，Notion 免費方案單檔 5MiB）、`isLibraryItems`（陣列，每個是有字串 `id`、`elements` 陣列的物件）、`saveLibrary`（`base` 不對就是衝突，否則 `version + 1`）。
- 存檔排進 outbox（`library`、`library`）。

## API（只有擁有者，訪客同一個 401）

- `GET /api/library` → `{ items, version }`；沒存過是 `{ items: [], version: 0 }`。
- `PUT /api/library` `{ items, base }`：整份覆蓋、`version + 1`，回 `{ items, version }`；`base` 不對回 409 `{ error: "conflict", version }`；格式不對 400；超過 5,000,000 bytes 回 413 `payload_too_large`。

## 前端

- `CanvasPage` 在擁有者、編輯模式時用 Excalidraw 的 `useHandleLibrary({ excalidrawAPI, adapter })`（`canvas/library.ts` 的 adapter）：
  - `load()`：`GET /api/library`，記下 `version`。
  - `save({ libraryItems })`：`PUT /api/library` 帶記下的 `version`。Excalidraw 存之前一定先 `load({ source: "save" })` 再把這次的增減套上去，所以別台裝置剛加的素材不會被蓋掉；兩次之間真的撞到時 409，Excalidraw 顯示「無法儲存素材庫」，素材庫面板維持原樣，下一次改動會重新讀。
  - `useHandleLibrary` 自己讀網址的 `#addLibrary=<網址>&token=<id>`（也聽 `hashchange`）、問要不要匯入、抓 `.excalidrawlib`（只准 Excalidraw 官方的網址）、透過 adapter 存起來，再把網址的 `#addLibrary` 拿掉。
- `libraryReturnUrl` 是這個 space 的 `/s/<id>`，從閱讀時的 space 面板按「瀏覽素材庫」也回到那個 space。
- 訪客、檢視模式不接、不打 API。

## Notion

- 新的「Think Library」資料庫（`SCHEMA_VERSION` 14），只有一個頁面：`Name`（「Excalidraw 素材庫」）、`Library ID`（`library`）、`Items`（素材數）、`Version`、`Updated`、`Content`（整份 `{ items }` 的 JSON 附檔，`library.json`）。素材庫只有改了才排進 outbox，所以每次推都重新上傳附檔。
- 重建順序 groups → feed groups → folders → feeds → spaces → articles → books → highlights → library → elements。附檔下載失敗就停在 library，繼續重建時再試；頁面被手動改壞（沒有附檔、不是 JSON、沒有 items）就跳過（記進 skipped）、素材庫是空的，但記下那個頁面，下次存檔蓋過它，不會另外建一頁。Notion 裡不只一頁時用 `Version` 最大的。

## 測試

- server：domain 規則、HTTP（讀寫、衝突、格式、大小、訪客 401）、sync worker 推上去、rebuild 讀回來、Notion schema。
- web：adapter 的單元測試。
- e2e：`npm run e2e -w web -- library`：用 `#addLibrary=` 開 space（素材庫網址指到測試伺服器），匯入後重新整理、換 space 都還在；privacy 情境加上 `/api/library`。
