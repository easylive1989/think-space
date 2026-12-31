# 0140. 離線打得開網站：只留程式的 Service Worker

- 狀態：採用
- 日期：2026-12-31
- 相關：[設計文件](../superpowers/specs/2026-12-31-offline-reading-design.md)（Task 1）、[0031](0031-pwa.md)（加到主畫面）、[0044](0044-trial.md)（試用版的 Service Worker）、[0056](0056-private-only.md)（隱私）

## 背景

從 iPhone 主畫面打開 Think Space，沒有網路時只看到瀏覽器的錯誤頁。Paul 要離線也讀得到文章，第一步是網站本身離線打得開。以前正式站沒有 Service Worker。

## 決定與做法

- **Service Worker 只留網站自己的程式**（`web/sw/site.js`）：首頁的 HTML 與它一開始就要的檔案（entry、靜態 import、CSS），約 60 個、壓縮後 230 KB。`/api/*` 不經過它，所以裡面沒有擁有者的內容，誰登入照舊由伺服器決定。
- **有網路時照舊**：換頁先問伺服器，連不到才用留下的那份；伺服器回錯誤（502 之類）照舊顯示。留下的 `/assets/` 檔案名稱帶內容的 hash，直接從裝置拿。不用 navigation preload：它連 `/api/*` 的換頁也會先問一次，交還給瀏覽器後又問第二次，Google 登入的一次性代碼就被用掉了。
- **`/api/*` 用瀏覽器的靜態路由（`addRoutes`）排除，不支援的瀏覽器就不裝**：只在 fetch 事件裡放著不管是不夠的。在 Chromium 實測，頁面被 Service Worker 接手後，離開頁面時送出的存檔（`keepalive`：文章、白板、讀到的位置）全部不見，因為頁面消失時 Service Worker 還沒回答。加上靜態路由後都送得到。所以 Safari 27（iOS 27）、Chrome 123 以前的瀏覽器照舊沒有離線功能，但不會掉資料。
- **一版整組換**：build 時 `web/vite-service-worker.ts` 把檔案清單寫進 `/sw.js`。安裝時確認 `/` 是同一版的，有一個檔案拿不到就整個不裝，留著原本的。裝好馬上接手、刪掉前一版。
- **載入 3 秒後才註冊**（`web/src/shell/service-worker.ts`），不和正在打開的頁面搶網路。嵌在 iframe 裡的頁面不註冊。
- **「連不到」和「沒登入」分開**：打開時 `/api/auth/me` 連不到，顯示「現在離線」（`web/src/pages/OfflinePage.tsx`），不是訪客頁。有沒有登入都是同一個畫面。網路回來、分頁回到前景、每 10 秒，或按「再試一次」時再問一次，問得到就在同一個網址重新載入。
- **已經開著的頁面留著**：離線時載不到某一頁的程式，不再重新載入整個網站（`lazy-with-reload.ts`），只在那一塊說載入失敗；問 AI 與快捷鍵清單用一則可以關掉的通知說。先問一次伺服器才決定要不要重新載入，因為連到不能上網的 Wi-Fi 時瀏覽器仍說有網路。
- **可以關掉**：`vite-service-worker.ts` 的 `ON` 改成 `false` 再部署，`/sw.js` 就換成 `web/sw/let-go.js`，瀏覽器會清掉留下的檔案、取消註冊、重新載入。回滾到這之前的版本時，那時的 `/sw.js` 也會取消註冊並重新載入，只是留下的程式檔不會清掉（不含擁有者的內容，沒有人再讀）。步驟在 [deploy.md](../deploy.md#關掉-service-worker)。
- 試用版不變：它的 build 沒有這個 plugin，`/sw.js` 照舊是它自己的。
- 測試：`web/test/service-worker.test.ts`、`offline-page.test.tsx`；e2e：`npm run e2e -w web -- offline-reading`。iPhone 上的行為要實機看，開發環境只有 Chromium。
