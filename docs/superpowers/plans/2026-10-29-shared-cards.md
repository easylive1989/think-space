# 共用卡片：實作計畫

設計：[2026-10-29-shared-cards-design.md](../specs/2026-10-29-shared-cards-design.md)。每個 Task 都先寫會失敗的測試、看它失敗、再實作；每個 Task 結束時 `npm test` 與 `npm run typecheck --workspaces --if-present` 要全綠。

## Task 1：共用內容的定義與同步規則（shared、domain）
- `shared/src/model.ts`：`ElementRecord.cardId?`。
- `shared/src/elements.ts`：`SHAREABLE_KINDS`、`canShare`、`sharedCardContent`、`sameSharedContent`、`withSharedCardContent`、`buildCardCopy`（和 `buildQuoteCard` 共用「放在右邊」的計算）。
- `server/src/domain/canvas.ts`：`StoredVersion` 加 `cardId`。
- `server/src/domain/shared-card.ts`：`planCopyUpdates`、`spacesShowingUpdates`、`planPlacement`、`planUnshare`；`DomainError` 加 `card_not_found`、`already_in_space`。
- 測試：`shared/test/card-copies.test.ts`、`server/test/domain/shared-card.test.ts`。

## Task 2：伺服器寫入（SQLite、use case、HTTP）
- migration v15：`elements.card_id`、`elements_by_card`、`spaces.card_revision`。
- `ElementRepository`：`find`、`copiesOf`、`applyCopyUpdates`、`addCopy`、`setCard`，`storedVersions` 帶 `cardId`；`SpaceRepository.bumpCardRevision`、`cardRevision`；`SpaceService.cardRevision`。
- `CanvasService`：`save` 同步副本；`place`；`unshare`。
- HTTP：`POST /api/spaces/<id>/cards`、`POST /api/spaces/<id>/elements/<eid>/unshare`、`GET /revision` 回 `cardRevision`。
- 測試：`server/test/application/shared-cards.test.ts`、`server/test/http-shared-cards.test.ts`（訪客 401）。

## Task 3：伺服器讀取（開畫布、提及、搜尋、隱私）
- `open` 回 `sharedCards`（依 viewer 過濾；`ElementRepository.liveCopiesOf`）。
- `domain/shared-card.ts` 的 `copyInPlaceOf`：已刪副本的提及由哪個副本代替（訪客只在原副本的 space 看得到時）。
- `relations.ts`：lookup 的副本代替、`placements`、`mentionedBy` 每張卡一筆（取看得到的最早副本）、`searchTargets` 每張卡一筆。
- `search.ts`：依卡片合併、`placements`。
- `shared/src/links.ts`：`CardPlacement`、`SpaceTargetSummary.placements`、`openTarget`（目前 space 有副本就開這裡的，不然第一個）。
- 測試：`server/test/shared-cards-read.test.ts`（含隱藏／公開混合的隱私情境）。

## Task 4：Notion
- `mapping.ts`：元素的 `Card ID` 屬性來回；`schema.ts` 補屬性；`rebuild.ts` 讀回 `card_id`。
- 測試：mapping 與 rebuild 測試。

## Task 5：畫布 UI
- 搜尋結果的「加到這個 space」／「已在此 space」（只有擁有者、在 space 裡），結果列出共用卡所在的所有 space（`SearchResults`、`SearchDialog`）。
- 共用標記「共 N 個 space」（`SharedBadge`，每張卡自己訂閱 `shared-cards.ts` 的 store，P1）與「共用卡片」面板（`SharedCardPanel`：其他 space、跳轉並選取、解除共用）。
- `save-queue.ts` 的 `adopt`：伺服器已經有的元素（剛放進來的副本）不再存一次。
- 點提及、關聯、搜尋結果時依 `placements` 跳到這個 space 的副本（`summaryTarget(s, here)`）。
- e2e：`web/e2e/scenarios/shared-cards.ts`。截圖（桌機、手機）放 `/mnt/project-files/shared-cards/`。

## Task 6：開著的畫布自動更新
- 伺服器：`GET /api/spaces/<id>/elements?shared=1` 只回這個 space 的共用卡元素（加上 `cardRevision`、`sharedCards`；看不到的 space 和不存在的一樣回 404）；`GET /api/spaces/<id>/revision` 多回 `cardRevision`。
- `revision-watch.ts`：`initialCardRevision` 與 `onCardsChanged`；`revision` 變了照舊提示重新整理，只有 `cardRevision` 變了才叫畫布更新，更新成功才記下新的 `cardRevision`（失敗下次再問）。
- `canvas/remote-cards.ts` 的 `withRemoteContent`：把別的 space 寫的文字與外觀套到這裡的副本（位置不動、版本加一），跳過正在編輯與還沒存的卡（它們存檔時會被當成衝突，不會默默蓋掉）；`SaveQueue.adopt` 記下伺服器的新版本，之後在這裡改就以它為基礎；`updateScene` 用 `CaptureUpdateAction.NEVER`，復原不會把別人的修改改回去。
- 測試：web 單元測試（`revision-watch`、`remote-cards`）、伺服器 HTTP 測試、e2e `shared-cards`（另一個視窗開著 A，B 改了內容後 A 不重新整理就更新、沒有「有新的變更」提示，接著在 A 改也能存）。

## Task 7：CLI 與 AI skills
- `think card place <卡片 id> --space <space>`（`POST /api/spaces/<id>/cards`，不給中心點：伺服器放在現有元素右邊）；輸出新副本的 id、位置、`cardId`、`alsoIn`（用 `lookup` 的 `placements`）。
- `think card unshare <元素 id>`：用 `lookup` 找出元素所在的 space；不存在、已刪除（lookup 回的是代替它的副本）、沒有共用的都說明原因。
- `think read` 的共用卡片多一個 `shared: { cardId, alsoIn: [{ spaceId, space, id }] }`（伺服器 `sharedCards`）。
- 錯誤說明：`card_not_found`、`already_in_space`。
- `docs/cli.md`（指令表、`think read` 輸出、「共用卡片」一節）、`skills/think-space`、`skills/think-space-organize`；`skills.test.ts` 認得 `think card …`。
- 測試：`cli/test/cli-shared-cards.test.ts`。

## Task 8：e2e、文件與審查
- 隱私：寫 privacy e2e 時發現訪客拿得到 `cardId`（第一個副本的 id，可能在隱藏 space），而且從 `cardRevision` 看得出卡片被別的 space 改寫過。補上 `domain/shared-card.ts` 的 `elementSeenBy`（訪客的元素沒有 `cardId`）與 `revisionsSeenBy`（訪客的 `cardRevision` 永遠 0，算進 `revision`）；domain、HTTP 測試與 privacy e2e（兩個方向的共用、刪掉的副本、被改寫的卡）。
- e2e：全部情境、perf 不退步。
- 更新 `CLAUDE.md` 架構重點、`docs/backlog.md`（Notion 手動編輯不會同步到其他副本等）、設計文件第 4、5 節。
- 請獨立 reviewer 審整個分支，然後開 PR，合併前問 Paul。

## 審查後的修正
獨立審查整個分支後修正（每項都先寫會失敗的測試）：
1. 卡片 id 改成第一次共用時產生的新 id：原本用來源元素的 id，來源解除共用後再放進 space，會和留著舊 id 的副本併成一張（互相蓋掉、搜尋合併）。
2. 開著的畫布：換上別的 space 的內容時清空復原紀錄（不然復原會蓋掉別人的修改）；正在編輯而跳過的卡會在下次輪詢補上；版本不比這個分頁新的回應不套用。
3. `[[` 候選從沒有這張卡的 space 提及時，優先給訪客看得到的副本；訪客的「被提到」只算他看得到的副本被提到的。
4. 同步過去的副本，Excalidraw 的 `version` 也加一（不然訪客看得出是從別處改的）；寫成別種元素的副本不傳出去；刪掉的副本被復原時，那個 space 已經有這張卡就變成獨立的一張。
5. 徽章 `memo`，平移時不跟著每張卡重繪。

第二次審查後再修正：
1. 同步過去的副本，`versionNonce` 與 `updated` 跟著寫入的那一份（原本是亂數與伺服器當下的時間）：伺服器的規則每次算出來都一樣，副本看起來也是那時候改的。
2. 開著的畫布換上別的 space 的內容時，元素的 Excalidraw `version` 至少到伺服器的版本，之後在這裡的修改不會比伺服器舊。
3. 副本被改成別種元素時，不再收到這張卡的內容。
4. 存不進去的卡（被伺服器拒絕或衝突）不再讓畫布每 10 秒重抓一次：只有重新整理才會好，提示已經顯示了。
5. 同一次存檔刪掉一個副本、又復原另一個（一次復原兩步）時，被復原的那個留在卡片裡。
