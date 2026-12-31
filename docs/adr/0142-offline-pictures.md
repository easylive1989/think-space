# 0142. 離線文章的圖片：只留網站上的，最多 200 MB

- 狀態：採用
- 日期：2026-12-31
- 相關：[設計文件](../superpowers/specs/2026-12-31-offline-reading-design.md)（Task 3）、[0141](0141-offline-articles.md)（離線文章）、[0140](0140-offline-shell.md)（Service Worker）

## 背景

離線文章的圖片原本都是灰框。設計時打算由 Service Worker 提供，但 [0140](0140-offline-shell.md) 之後 `/api/*` 用靜態路由直接到伺服器，Service Worker 看不到圖片的請求。

## 決定與做法

- **圖片和文章一起放在 IndexedDB**（`web/src/offline/shelf.ts` 的 `images`、`imageData`），離線的文章頁把網址換成 `blob:`。Service Worker 不用改，離開頁面時的存檔不受影響。
- **只留網站上的圖片**（`/api/files/<id>/display`）。別的網站的圖片不留，離線時是灰框。
- 文章存好後一張一張抓，瀏覽器多半已經有了。同一張圖只存一次，最後一篇用到它的文章離開時一起刪。
- **最多 200 MB**：放不下時，從最久沒讀的文章的圖片開始拿掉，那篇的文字留著，下次連線打開時再存。
- 清掉的規則和文章一樣，在同一個 transaction 裡：登出、401、關掉設定、30 天沒連線。
- 測試：`web/test/offline-shelf.test.ts`、`offline-reading.test.tsx`；e2e：`offline-pictures`。
