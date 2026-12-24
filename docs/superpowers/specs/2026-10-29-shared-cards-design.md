# 共用卡片（同一張卡出現在多個 space）：設計

日期：2026-10-29。需求來自 Paul：同一張便利貼可以出現在兩個以上的 space，在 A 編輯、B 看到的內容跟著變；工具列「便利貼那一組」的卡片都要有這個特性。以下決定都經過兩輪問答確認。

## 1. 使用者看到的行為

**範圍：** 便利貼、文字卡、矩形框卡、圓形框卡、純文字（A）、嵌入網頁或影片。圖片與 Excalidraw 原生圖形、文字、框、箭頭不算。

**加到另一個 space（唯一入口）：**
- 擁有者在某個 space 裡打開全域搜尋，元素結果是上述卡片時，多一個「加到這個 space」按鈕。
- 按下後在目前畫面的正中央放一張共用的卡（大小跟來源一樣），選取它，關閉搜尋。
- 卡片已經在這個 space 時按鈕變成「已在此 space」，不能按。
- 一般的複製貼上照舊產生**獨立副本**，不會變成共用。

**共用什麼：** 文字、字級、對齊、便利貼底色、框卡的形狀與底色；嵌入的標題與網址。位置、大小、旋轉、上下層順序每個 space 各自決定。

**刪除與解除共用：**
- 在 A 刪掉只拿走 A 的那張，B 的還在；全部 space 都刪掉，卡片才算不存在。
- 刪掉 space 只拿走那個 space 裡的卡。
- 「解除共用」放在標記打開的「共用卡片」面板裡（擁有者才有，會先確認）：這個 space 的那張變成獨立副本（內容不變），其他 space 的不受影響。

**標記：** 共用卡右下角有小標記「共 N 個 space」（右下角比較不會蓋到文字），點下去打開「共用卡片」面板，列出其他 space，點了跳過去（並選取那張卡）。N 與清單只算看的人看得到的 space；只看得到一個時不顯示標記。

**同步更新：** B 開著時有人在 A 改了共用卡的內容，B 在下一次檢查（10 秒）自動換上新內容，不跳「請重新整理」。B 剛好也在改同一張時，照現有的版本檢查回報衝突，不會默默蓋掉。

**搜尋：** 同一張共用卡只列一筆，旁邊列出它所在的 space（只列看得到的）。點了跟提及一樣：目前 space 有這張卡就跳到這裡的，沒有就跳到最早放這張卡的那個。

**提及 `[[ ]]`：** 提及指向卡片本身。目前這個 space 裡有這張卡就跳到這裡的，沒有就跳到最早放這張卡的 space。「被提到」與反向連結算在卡片上，每個 space 看到的一樣，同一張共用卡只列一次。

**CLI：** `think card place <卡片 id> --space <space id>` 把既有卡片放進另一個 space（放在現有元素的右邊，和最上面對齊）；`think card unshare <元素 id>`；列出 space 內容時標出共用卡和它在哪些 space。

## 2. 資料模型：「連動的副本」

選擇：**每個 space 裡還是各自一個元素（各有 id、位置），同一張卡的元素用 `card_id` 串在一起，寫入時在同一個 transaction 裡把共用內容同步到其他元素。** 沒有另外的 cards 表。

考慮過的另一個做法是新增 `cards` 表存內容、元素只存位置（也就是第二輪說的「Think Cards」Notion 資料庫）。最後沒選，原因：
- 所有讀卡片內容的地方（開畫布、搜尋索引、提及、Notion 同步、從 Notion 重建、CLI）都要改成 join 兩張表，舊卡還要整批搬家、整批重推 Notion。
- 連動副本的做法裡，每個元素在 SQLite 和 Notion 都是完整的一份，現有的讀取路徑幾乎不動，重建也不用新順序。
- 代價是內容在每個副本各存一份；共用卡數量少、內容小，可以接受。

**SQLite（schema v15）：**
```sql
ALTER TABLE elements ADD COLUMN card_id TEXT;
CREATE INDEX elements_by_card ON elements(card_id) WHERE card_id IS NOT NULL;
```
- `card_id` 為 NULL：一般（沒共用）的元素，和現在一樣。
- 共用時，同一張卡的所有元素（包括已刪除的）`card_id` 相同，值是第一次共用時產生的新 id（來源元素的 `card_id` 也設成它）。不用來源元素自己的 id：來源元素解除共用後再放進別的 space 時，會用同一個 id 開新卡，和還留著舊 `card_id` 的副本併在一起（審查時發現）。
- `card_id` 只由伺服器設定（放進 space、解除共用、從 Notion 重建）；一般的元素寫入不會改它，所以 Excalidraw 的複製貼上（新 id）不會變成共用，undo 復原刪掉的元素（同 id）仍然是共用的。
- `ElementRecord` 多一個選填的 `cardId`。

**共用內容的定義**放在 `shared/src/elements.ts`（`canShare`、`sharedCardContent`、`sameSharedContent`、`withSharedCardContent`、`buildCardCopy`），畫布、伺服器、CLI 共用：
- `text`、`kind`
- 卡片：整個 `customData`（`kind`、`fontSize`、`shape`、`fill`、`textAlign`、`verticalAlign`，以後加的卡片設定也自動算進來），以及 `backgroundColor`（便利貼底色）
- 嵌入：`link` 與 `customData`（`title`）
- 卡片的 `link`（`thinkspace://card/<元素 id>`）是每個副本自己的，不算共用內容。

## 3. 寫入規則（domain）

`domain/canvas.ts` 的 `planSave` 照舊決定這個 space 的寫入；`domain/shared-card.ts` 的純函式 `planCopyUpdates` 決定要同步到哪些副本：
- 對每個寫入成功的 upsert，若它有 `card_id` 且共用內容和伺服器上的不同，就把新內容套到同一張卡的其他元素（保留它們自己的位置、大小等），每個版本 +1。
- 已刪除的副本也一起更新內容與版本（不進 outbox），這樣在別處 undo 復原舊副本時，舊的 `base` 會被擋成衝突，不會把舊內容同步回去。
- 衝突照現有規則只看被寫入的那個元素；副本被同步改過之後，其他人基於舊版本的寫入自然會被擋下。
- `atomic` 的批次：整批通過才同步。
- 同一張卡在同一個 space 最多一個元素（放進 space 時檢查），所以同步一定是跨 space。

`application/canvas-service.ts` 的 `save` 在同一個 transaction 裡：`planSave` → `apply` → `planCopyUpdates` → 寫入副本（搜尋索引、提及連結、outbox 一起更新）→ bump 這個 space 的 `revision`，以及被同步到的 space 的 `card_revision`（見第 5 節）。

**放進 space（`CanvasService.place`，規則在 `planPlacement`）：** `POST /api/spaces/<id>/cards`，body `{ from: 元素 id, center?: { x, y } }`，只有擁有者。
- 來源必須是活著的卡片元素（sticky、markdown、embed），不然 404 `card_not_found`。
- 目標 space 已經有同一張卡：409 `already_in_space`。
- 新元素（`buildCardCopy`）：新 id、複製來源的內容、大小與角度，不帶來源 space 的框、群組與箭頭，`card_id` 設好、版本 1、z-order 放最上面；有 `center` 就以它為中心（畫面正中央），沒有就放在現有元素右邊、和最上面對齊（和 `buildQuoteCard` 同一套）。
- bump 目標 space 的 `revision`；回傳新元素與新的 `revision`（畫布用它告訴 revision-watch 這是自己的寫入）。

**解除共用（`CanvasService.unshare`，規則在 `planUnshare`）：** `POST /api/spaces/<id>/elements/<元素 id>/unshare`，只有擁有者。把那個元素的 `card_id` 設成 NULL 並進 outbox（Notion 的 `Card ID` 跟著清掉）。剩下的活副本只剩一個時，它的 `card_id` 也清掉。內容沒變，所以**不改版本**，也不 bump `revision`，開著的分頁不會因此誤報衝突。

## 4. 讀取、提及、搜尋與隱私

**開畫布：** `GET /api/spaces/<id>/elements` 多回 `cardRevision` 與 `sharedCards: Record<元素 id, { id: 元素 id; spaceId; spaceName }[]>`，列出這個 space 裡每張共用卡在**其他**、看的人看得到的 space 裡的副本，依放進去的時間排序；沒有其他看得到的副本就不列。一次查詢（`elements_by_card` 索引），不影響 500 元素 1 秒內開啟。

**提及：**
- `[[X]]` 先找元素 X。X 活著且看得到：照舊。
- X 已刪除、但同一張卡還有活著的副本：解析成看得到的副本裡最早的那個。**只有在 X 本身所在的 space 看的人看得到時才這樣做**；X 在隱藏的 space 時，訪客得到的回應和今天一樣（`private`），和不存在的 id 完全相同。
- 摘要（`SpaceTargetSummary`）多一個選填的 `placements: { id; spaceId; spaceName }[]`（看得到的副本，依時間排序）；畫布點提及時，目前 space 在清單裡就跳到這裡的副本，不然跳第一個。
- 「被提到」、反向連結：指向同一張卡任何一個副本 id 的提及都算；來自同一張卡多個副本的提及只列一次（取看得到的第一個）。
- `[[` 候選（`searchTargets`）同一張卡只列一筆。

**搜尋：** 每個副本照舊各自進索引；結果依 `COALESCE(card_id, id)` 合併成一筆，`ElementHit` 多一個選填的 `placements`（看得到的副本）。訪客只會看到公開 space 的副本。

**訪客分不出一張卡是不是和他看不到的 space 共用**（規則在 `domain/shared-card.ts`）：
- `elementSeenBy`：訪客拿到的元素沒有 `cardId`（第一個副本可能在隱藏的 space，`cardId` 就是它的 id）。
- `revisionsSeenBy`：訪客的 `cardRevision` 永遠是 0，`card_revision` 加進 `revision` 一起給，所以從隱藏 space 改寫過來的內容，看起來和這個 space 自己的修改一樣（見第 5 節）。

**隱私檢查（加進 `npm run e2e -w web -- privacy`）：** 公開的 A 與隱藏的 B 之間兩個方向各共用一張卡，另一張在 B 的副本被刪掉，B 再改寫一張 A 也有的卡：
- 訪客開 A：`sharedCards` 是空的、沒有任何元素帶 `cardId`；`/revision` 的 `cardRevision` 是 0；`?shared=1` 沒有元素。
- 訪客搜尋、`[[` 候選、`relations`：B 的副本 id 不出現在任何回應裡（lookup 只回訪客自己送的 id）。
- 訪客 lookup B 那些副本的 id（包括被刪掉的）：和不存在的 id 回應完全相同（`private`）；`relations` 也一樣。

## 5. 開著的畫布怎麼自動更新

- `spaces` 加 `card_revision INTEGER NOT NULL DEFAULT 0`（同一個 v15 migration）。別的 space 的寫入同步改到這個 space 的副本時 bump 它，**不動** `revision`，所以這個 space 自己的存檔判斷（`noteOwnSave`）不受影響。
- `GET /api/spaces/<id>/revision` 多回 `cardRevision`。`revision-watch.ts` 看到 `cardRevision` 變了（而 `revision` 沒變）就呼叫 `onCardsChanged`，不跳重新整理提示。
- 畫布接著打 `GET /api/spaces/<id>/elements?shared=1`（只回這個 space 的共用卡元素），規則在 `web/src/canvas/remote-cards.ts` 的 `remoteCardUpdate`，只看伺服器版本比這個分頁知道的新的副本（自己的存檔回應可能比這次讀取先到，舊的回應不能蓋回去）：
  - 正在編輯、或存檔佇列裡還有沒存的修改：不動，下次輪詢再拿一次（它要是先存了，會被擋成衝突，照現有提示）。
  - 否則把共用內容套到畫面上的元素（保留位置等），並把存檔佇列記的伺服器版本更新成新的，之後在這裡改不會誤報衝突。
  - 有換掉內容時清空復原（undo）紀錄：Excalidraw 的復原會把這裡改過之前的文字直接寫回去，而存檔是以新版本為基礎，伺服器會收下，等於默默蓋掉別的 space 的修改（審查時發現，e2e 用 Excalidraw 的「復原」按鈕重現過）。
- 訪客：`cardRevision` 永遠是 0、`card_revision` 算進 `revision`（第 4 節），所以訪客的畫面照舊提示「有新的變更，重新整理以查看」，不自動換內容。

## 6. Notion

- 元素資料庫加一個 `Card ID` 文字屬性（`ensureProperties` 會補上）。同步元素時一起寫；從 Notion 重建時讀回 `card_id`。重建順序不變。
- 在 Notion 手動改了某個副本的文字，不會自動同步到其他副本，要等下次在 Think Space 裡改它才會。這點寫進 `docs/backlog.md`。
- 已經存在的卡片不會自動合併，就算內容一模一樣也一樣。

## 7. 不做的事

- 共用其他元素（圖片、原生圖形、框、箭頭）。
- 即時（秒級）協作；仍然是 10 秒輪詢。
- 搜尋以外的入口（例如右鍵「也放到 space…」）。

## 8. 測試

- `test/domain/`：`planCopyUpdates`、`planPlacement`、`planUnshare`（內容沒變不同步、同步到已刪除的副本、atomic 衝突不同步、只改位置不同步）。
- server：放進 space（各種錯誤）、解除共用、同步跨 space 寫入與 revision／card_revision、搜尋合併、提及解析與 placements、被提到去重、migration v15、Notion mapping 的 `Card ID` 來回。
- shared：`sharedCardContent`、`withSharedCardContent`。
- web 單元：revision-watch 的 `onCardsChanged`、套用遠端內容不動正在編輯或未存的副本。
- CLI：`card place`、`card unshare`、列出時的共用標記。
- e2e：在 A 加卡 → 在 B 用搜尋加進來 → 在 A 改文字 → B 不重新整理就看到新內容；標記與跳轉；privacy 情境（第 4 節）；perf 不退步。
