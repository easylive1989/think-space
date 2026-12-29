# 0129. 伺服器裡沒有訪客的分支，只在 route 擋

- 狀態：採用
- 日期：2026-12-29
- 相關：[0056](0056-private-only.md)、[0006](0006-domain-layer.md)、[0007](0007-shared-cards.md)、`server/test/http-every-route.test.ts`

## 背景

從前有公開的白板與文章，所以 domain 與查詢都帶著「誰在看」（`Viewer`），替訪客遮掉提及的名字、共用卡片在哪裡等等。2026-11-27 起沒有公開的東西，每條 route 先用 `requireOwner` 擋掉訪客，那些分支再也走不到，卻還要跟著每個功能一起改、一起測。

## 決定與做法

- **拿掉 `Viewer` 與所有訪客的分支**：`domain/viewer.ts`（與它的 Lean 證明）、`domain/mention-policy.ts`、`*SeenBy`、`copyInPlaceOf`；`RelationsReader`、`Searcher`、`SpaceService`、`CanvasService`、`GroupService` 不再收「誰在看」。提及的摘要沒有 `private`（「私人內容」）這一種，只有還在與已刪除。
- **擋訪客的只有 HTTP 這一層**：`requireOwner` 回同一個 401，檔案回 404。少了裡面那一層，所以靠兩個檢查守著：`http-every-route.test.ts` 對 app 裡的每一條 route 用訪客的身分打一次（新的 route 會自動納入），e2e `privacy` 從瀏覽器與 API 再看一次。
- **網頁的 `owner` 判斷留著**：文章裡嵌入的白板（`ViewOnly`）用它畫成只能看的樣子，還沒登入時也用它。
- 以後要是又有公開的東西，從這裡之前的程式重新設計，不是把舊的分支加回來。
