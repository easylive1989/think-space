# 0007. 共用卡片：同一張卡在多個白板是連動的副本

- 狀態：採用
- 日期：2026-10-29
- 相關：設計文件 [2026-10-29-shared-cards-design.md](../superpowers/specs/2026-10-29-shared-cards-design.md)（[`ed8825c2`](https://github.com/easylive1989/think-space/commit/ed8825c2)，2026-10-29）

## 背景

同一個想法要放在好幾個白板上，改一處其他地方跟著變。

## 決定與做法

**共用卡片（同一張卡在多個 space）：**
- 「連動的副本」：每個 space 各有自己的元素（自己的 id、位置、大小），同一張卡的元素 `elements.card_id` 相同（schema v15；第一次共用時產生的新 id，不是任何元素的 id，否則第一個元素解除共用後再放進 space 會併回舊卡）。沒有另外的 cards 表。
- 只能共用便利貼（`shared/src/elements.ts` 的 `canShare`）；嵌入 2026-12-10 起不是卡片（開發者的要求）：不能共用，每個白板各自一份（以前共用的每次開資料庫由 `db/schema.ts` 的 `separateSharedEmbeds` 拆開），不在卡片頁、不在 `[[` 候選（搜尋照樣找得到，以前寫好的提及照常打得開）。畫線卡也用 `card_id` 連動，但規則不同（見下方「畫線」），不能解除共用。共用內容是 `text` 加 `sharedCardContent`（整個 `customData`、便利貼底色）；位置、大小、旋轉、z-order、框是各自的。
- 寫入任何一個副本時，`CanvasService.save` 在同一個 transaction 裡用 `domain/shared-card.ts` 的 `planCopyUpdates` 把新內容寫到其他副本（已刪除的也改內容與版本，擋住舊的 undo），被改到的 space bump `card_revision`（不是 `revision`）。開著的畫布看到 `cardRevision` 變了就打 `GET /api/spaces/<id>/elements?shared=1` 換上新內容（`canvas/remote-cards.ts`），正在編輯或沒存的卡先不動、下次再補；換了內容就清空復原紀錄（不然 undo 會蓋掉別的 space 的修改）。
- `card_id` 只有伺服器會設：放進 space（`POST /api/spaces/<id>/cards`，入口是 space 裡全域搜尋的「加到這個 space」、`think card place`）、解除共用（`POST …/elements/<id>/unshare`、`think card unshare`）。一般寫入、複製貼上不會改它。
- 讀取：搜尋、`[[` 候選、被提到都以卡片為單位合併成一筆；`SpaceTargetSummary.placements` 列出看得到的副本，`openTarget` 開目前 space 的那個，沒有就開第一個。提及已刪除的副本會由看得到的副本代替（訪客只在那個副本的 space 是公開時）。這些都只有擁有者；訪客只從 `lookup` 拿到摘要。
- 隱私（這些訪客的規則 2026-12-29 拿掉了，見 [0129](0129-no-visitor-branches.md)）：訪客拿不到 `cardId`，`cardRevision` 永遠是 0（算進 `revision`），`sharedCards` 永遠是 `{}`，摘要不帶 `placements`（只有提及的副本已刪除時，帶代替它的那一個，`openTarget` 才打得開），所以分不出一張卡有沒有共用（`domain/shared-card.ts` 的 `elementSeenBy`、`revisionsSeenBy`、`sharedCardsSeenBy`、`placementsSeenBy`）。
- 設計見 [docs/superpowers/specs/2026-10-29-shared-cards-design.md](../superpowers/specs/2026-10-29-shared-cards-design.md)。
