# 本機試用版（try.thinkspace.page）：設計

2026-11-19，Paul 確認（範圍、網域、放 main、固定的 RSS、e2e）。

- 第一版：想把正式站幾乎所有功能搬進瀏覽器。
- Fable 審查（做得出來，但要先改設計；照第一版的範圍是「多帳號」等級的工作量）。
- 第二版：Paul「不一定要做到一模一樣，核心功能有就好」→ 只做核心。
- 第三版（這份）：Paul 決定放 `try.thinkspace.page`、程式放 `main`、試用版做好就固定（正式站加新功能不一定要更新它）、加上**固定的** RSS（試用者不能調整，只是看功能）、e2e 可以。

---

## 0. 結論

**做法：** 伺服器的 route、service、repository、migration 照樣搬進瀏覽器，在 Service Worker 裡跑，資料只在使用者自己的瀏覽器（Task 0：Chrome 與 WebKit 都跑通，見最後一節）。

**範圍：** 白板＋閱讀區的筆記＋提及＋搜尋＋固定的 RSS 收件匣。圖片、書庫、AI、匯出、斷網也能用都不做。

**「做好就固定」省掉的：** 第二版要先重構正式站的伺服器組裝、讓 CI 用兩種資料庫跑全部測試，這些都不做了。試用版自己組裝它要的那幾個 service 與 route（約 150 行，在 `trial/`），CI 只檢查它還 build 得起來。部署是手動的（移動 `trial` 這個 git tag），正式站加新功能不會跑到試用版。資料庫的版本問題也幾乎沒了：試用版很少更新，更新時舊資料升不上去就「清空重來」。

**正式站只改三個小地方：** 防誤註冊的 `/sw.js`、邀請保留 `try` 等名稱、landing 加「先試試看」。

## 1. 第一版有什麼

| 功能 | 第一版 | 說明 |
|---|---|---|
| 白板：便利貼、箭頭、框、Excalidraw 原生圖形與文字、素材庫 | ✅ | |
| 嵌入網頁、YouTube | ✅ | 要網路才看得到內容；範本裡不放 |
| 白板卡、共用卡片、卡片牆 | ✅ | 同一份 SQL |
| 閱讀區：資料夾、筆記（markdown 編輯）、文章裡的畫線 | ✅ | |
| 提及 `[[`、被提到、全域搜尋、最近觀看 | ✅ | |
| RSS 收件匣 | ✅ 固定 | 已經訂好的幾個訂閱，不能新增、刪除、改網址、分組；可以看、略過、儲存（見第 3 節） |
| 圖片、書庫、PDF／EPUB、影片 | ❌ | |
| 存網址、剪輯擴充功能、Podcast、AI、翻譯、逐字稿、HTML 文章 | ❌ | |
| 公開分享、帳號、登入、API token、connector、備份、管理、匯出 | ❌ | 橫幅說「試用的內容帶不走」 |
| 斷網也能用、加到主畫面 | ❌ | Service Worker 只處理 `/api/*`；名稱叫「本機試用」 |

拿掉的功能：試用版的 build 帶一個 `TRIAL` 旗標，網頁照它藏入口；試用版的 Service Worker 根本不組那些 service，打那些 API 是 404。正式站不加功能開關（之後要依帳號開關功能時另外做）。

## 2. 怎麼運作

```
try.thinkspace.page（Cloudflare Pages，純靜態檔）
├─ 網頁：web 的另一個 build（TRIAL）
├─ trial-feeds.json：固定訂閱的內容，每次部署時更新
└─ Service Worker（只處理 /api/*）
   ├─ Hono＋試用版自己組的 route、service（server/src 裡的同一份程式）
   ├─ SQLite WASM：資料庫在記憶體，有寫入就整份存到 IndexedDB，存好才回應
   └─ 不處理頁面與靜態檔
```

**頁面要先被接手才畫東西：** 網頁先確認 Service Worker 接手了；沒有就註冊、等它，還不行就重新載入一次，再不行顯示「這個瀏覽器不能用試用版，請用 Safari 或 Chrome 開啟」。`/api/auth/me` 回 `trial: true`，沒看到它就不當訪客，改顯示「試用版沒有啟動」。靜態主機的 `/api/*` 一律 404。

**存檔規則：**
- 用 SQLite 的變更計數判斷這次請求有沒有寫，有寫才存。
- 最近觀看這類掉了也沒關係的寫入不等存檔，併到下一次。
- IndexedDB 用 `strict`，帶遞增的代數，對不上就重讀。
- 存檔失敗：丟掉記憶體裡的資料庫、從 IndexedDB 重讀，再回錯誤。
- 資料庫上限 16 MB，滿了說「試用空間滿了」。

**Service Worker 的防護：**
- 只在 build 時寫死的主機名稱（`try.thinkspace.page`、e2e 的 localhost）運作，不是就取消註冊自己。
- 正式站 `/sw.js` 是一支幾行的「自我取消註冊」：萬一試用版被部署錯地方，正式使用者的瀏覽器會自己恢復。
- 對 `/api/*` 只接受不是導覽（`mode !== "navigate"`）的寫入，並掛正式站的同源檢查 `sameOriginWrites`。
- 邀請帳號時保留 `try`、`www` 等名稱。
- 下架步驟寫進 `docs/deploy.md`：先換成自我取消註冊的版本放一段時間再拿掉。

**更新：** 新版的 Service Worker 不搶，等所有分頁關掉才換；網頁與 Service Worker 同一個 build 編號，對不上就提示重新整理。資料庫記下它的 schema 版本，升級前在 IndexedDB 留一份舊的；升級失敗時顯示「這份試用資料是舊版的，清空重來」。

**儲存：** IndexedDB。Safari 7 天沒打開會清掉；橫幅寫「資料只存在這個瀏覽器，可能會被清掉」。

## 3. 固定的 RSS

- **訂閱清單寫死**（`trial/feeds.ts`）。因為試用站會把 feed 的內容放成自己的靜態檔，挑授權允許轉載的，或只有標題與連結的（2026-11-19 的提案，等 Paul 確認；這台機器連不到這些網站，網址與有沒有全文要等排程第一次跑時確認）：
  - 報導者（深度報導，CC BY-NC-ND）
  - 全球之聲 繁體中文版（世界各地的公民報導，CC BY）
  - 阮一峰的網路日誌（科技週刊，簡體，CC BY-NC-ND；順便展示繁簡互搜）
  - Our World in Data（數據文章，CC BY）
  - NASA Image of the Day（每日一張太空照片，公有領域）
  - xkcd（科學漫畫，CC BY-NC）
  
  （Paul 2026-11-19 確認這 6 個，不要 Wikipedia 與 Hacker News。）
  
  每個 feed 只留最新 20 則；沒有全文的條目儲存時只存摘要與原文連結；存下的文章照正式站的格式帶「作者 · 網站」與來源網址。範本建好這些訂閱。試用版沒有「管理訂閱」、新增、取消、改網址、分組、匯入 OPML，那些 API 是 404。
- **內容是靜態檔：** 每次部署時（2026-11-19 改成 Paul 從自己的電腦手動部署，原本是 GitHub Actions 每天一次）用伺服器現有的抓取與解析（`safe-fetch.ts`、`feed-parse.ts`）在 Node 裡抓這幾個 feed，寫成 `trial-feeds.json`（已經是 `FeedContent` 的格式：標題、連結、摘要、全文、圖片網址、時間），連同程式一起部署到 Pages。**沒有任何轉送服務**，試用站沒有東西能被拿去抓別的網址。
- **Service Worker 裡：** 試用版的 `FeedReader` 從 `trial-feeds.json` 讀（只認清單上的網址），`FeedService` 的更新、收件匣、略過、移回照原本的程式跑。打開收件匣時讀一次（有新的就加進去）。
- **儲存：** 試用版的 `PageReader` 一律「抓不到」，所以走現有的退路（`FeedService` 的 `saveEntry` → `clipArticle`）：用 feed 附的全文存成文章。HTML 轉 markdown（Defuddle）很大又要 DOM，所以排程在 Node 裡先用 `clip.ts` 的 `clipPage` 轉好、放進 `trial-feeds.json`，試用版的 `PageClipper` 只照網址拿轉好的那份。沒有全文的條目存成摘要加原文連結（排程一樣先做好）。
- 條目的圖片照正式站，從原站載入（不帶 referrer）。隱私權政策寫上。
- 部署：Paul 從自己的電腦手動跑 `npm run deploy -w trial`（wrangler 登入他自己的 Cloudflare），沒有自動部署與排程，RSS 只在他部署時更新（2026-11-19 Paul 選的）。

## 4. 安全與隱私

- **網域 `try.thinkspace.page`（Paul 決定）。** 它和 `*.thinkspace.page` 是同一個 site，所以 CSP、邀請保留 `try` 是必要條件；正式站現有的 `__Host-` cookie、同源檢查、沒有 CORS 照樣擋得住。DNS 加一筆 `try` 指到 Pages，蓋過 VPS 的萬用字元。
- **CSP 照正式站：** Pages 的 `_headers` 帶 CSP、`Referrer-Policy`、`X-Content-Type-Options`，build 時從 `shared/src/csp.ts` 產生；`/sw.js` 與 `index.html` 不快取；`noindex`。部署後檢查 header 真的在。
- 試用站不設 cookie、沒有 API，別人看不到任何試用資料。
- 第三方請求：Excalidraw 的字型（esm.sh）、RSS 條目的圖片、使用者自己放的嵌入。
- 隱私權政策加一段（寫準確：內容不送到我們的伺服器；Cloudflare 看得到 IP 與請求；esm.sh、RSS 條目的圖片、嵌入的網站也是）。授權頁加上試用版送到瀏覽器的伺服器套件（hono、zod、opencc-js、SQLite WASM）。
- 共用電腦：設定頁有「清空重來」。

## 5. 支援的瀏覽器

- 要過：桌機 Chrome、Edge、Safari、Firefox；iPhone Safari；Android Chrome。
- 不支援時是退路頁，不是白畫面：LINE、Facebook、Threads 的內建瀏覽器（可能沒有 Service Worker）、私密視窗。
- 這台雲端機器能測 Chromium 與 WebKit（Safari 的引擎，Linux 版），下載不到 Firefox；CI（GitHub Actions）可以裝 Playwright 的三個引擎，所以 e2e 的 `trial` 情境在 CI 用 Chromium、WebKit、Firefox 跑。iPhone 實機與 LINE 請 Paul 用暫時的網址看一次。

## 6. Task 拆分

0. **實驗**（做完了，見最後一節）。
1. **試用版的核心**（`trial/`）：better-sqlite3 介面的 WASM adapter（補審查 M6 的差異：外鍵、型別檢查、多句 SQL、BigInt、錯誤碼、statement 快取）、組裝、存檔規則、防護、版本；`search/normalize.ts` 改用 `opencc-js/t2cn`（正式站也變小）、`isFileId` 搬出 `file-store.ts`、`stored-keys.ts` 拆開（讓這幾個檔不帶 Node 的東西進來）。單元測試：adapter 跑一批伺服器的 sqlite、搜尋、提及、共用卡片測試；存檔規則。
2. **網頁的試用模式**：`TRIAL` build、藏入口、接手檢查、橫幅、「清空重來」、退路頁、範本（經 API 建）。
3. **固定的 RSS**：`trial/feeds.ts`、抓取腳本、試用版的 `FeedReader`／`PageReader`、收件匣藏起管理的入口。
4. **正式站的三個小改動**：`/sw.js`、邀請保留名稱、landing 的「先試試看」。
5. **build 與上線**：`npm run build:trial`、`_headers`、部署腳本（Paul 從自己的電腦跑，同時更新 RSS；2026-11-19 以前是 GitHub Actions）、CI 檢查試用版 build 得起來與大小、隱私權政策與授權頁、`docs/deploy.md` 的上線與下架步驟。VPS 不動。

## 7. e2e 測試案例（Paul 已確認第二版的 17 條；第三版加 18、19）

新情境 `trial`：harness 提供試用版的靜態檔與一份固定的 `trial-feeds.json`，後面沒有伺服器 API。1–12、18 在 CI 用 Chromium、WebKit、Firefox 都跑。

1. 第一次打開：範本的白板清單與橫幅；沒有請求送到伺服器的 `/api/*`；沒有 cookie。
2. 資料留得住：便利貼、箭頭、資料夾、筆記、文章裡的畫線；重新整理、關掉再開都在。
3. 搜尋與提及：中文便利貼搜得到；`[[` 候選；被提到。
4. 共用卡片：放進第二個白板，改一個另一個跟著變。
5. 版本檢查：兩個分頁改同一張便利貼，後存的拿到衝突。
6. 拿掉的功能：沒有圖片、書庫、AI、翻譯、存網址、公開、帳號、API token、connector、備份、匯出、管理訂閱；設定頁只有「閱讀」與「清空重來」；那些 API 是 404。
7. 清空重來：只剩範本；另一個分頁存檔說「找不到這個白板」。
8. 空間滿了：說「試用空間滿了」，已有的讀得到、刪得掉；失敗那次的內容不會冒出來。
9. 沒被接手（強制重新整理）：不會出現訪客首頁。
10. 別的網站用表單 POST 塞不進來。
11. 舊版資料：升級成功；失敗時顯示「清空重來」。
12. 手機尺寸：橫幅、新增便利貼、重新整理後還在。
13. 兩個 profile 互不相通。
14. 正式站不受影響：沒有 Service Worker、沒有下載試用版的程式；模擬部署錯時被 `/sw.js` 取消；正式站所有 e2e 照常通過。
15. CSP：試用站的頁面帶和正式站一樣的 CSP。
16. 效能（`perf`）：500 元素白板 1 秒內、平移 ≥ 50fps、打字 ≤ 50ms；20 MB 資料庫的存檔時間記下來。
17. 隱私權政策與授權頁有試用站的段落與套件（`visitor`）。
18. **RSS：** 收件匣列出固定訂閱的條目；沒有管理訂閱、新增、取消、改網址的入口，那些 API 是 404；略過、移回、儲存可用，儲存的文章有 feed 的全文；換一份新的 `trial-feeds.json` 後重新打開，新條目出現、舊的不重複；整個過程沒有請求送到清單以外的 feed 網址。
19. **抓取腳本**（單元測試）：只抓清單上的網址；一個 feed 抓不到不影響其他的、保留上次的內容。

## 8. Task 0 的結果（2026-11-19）

原型：伺服器真正的 route、service、repository、migration 加 Hono 與 SQLite WASM（`@sqlite.org/sqlite-wasm` 3.54.1）包成一支 Service Worker，網頁是沒改過的 `web/dist`，靜態主機沒有 API、帶正式站的 CSP。

- **Chrome（Fable）：** 伺服器單元測試接 WASM adapter 1092/1127 通過（失敗的 35 個都是要開磁碟上的檔案）；FTS5 trigram 中文搜尋可以；500 張卡的白板第一張卡出現 380–450 ms；先回應再存、強制停掉 Service Worker 5 次掉 5 次，存好才回應 0 次；強制重新整理時頁面不受控、請求打到靜態主機；別的網站用表單 POST 能寫進去（沒掛 `sameOriginWrites` 時）。
- **WebKit（WebKitGTK 2.52.6）：** 接手 177 ms、開機 227 ms；建白板、存便利貼、版本衝突、中文搜尋、被提到正常；換一支 Service Worker 後從 IndexedDB 讀回、閒置 65 秒後照樣能存；真的網頁（白板清單、白板、筆記、最近觀看、搜尋）畫得出來；500 張卡的白板開 34 ms、存 14 ms；27 MB 的資料庫開 117 ms、存 76 ms（p95 104 ms）、冷開機第一個請求 661 ms；`navigator.storage.estimate` 沒有。
- **沒測到：** Firefox（雲端環境下載不到，改由 CI 的 Playwright 跑）、iPhone 實機與 LINE 內建瀏覽器（原本第一次部署時先不放連結；2026-11-19 Paul 要 landing page 直接附上試用版的連結，上線後請他用手機走一遍）。

## 9. 還要 Paul 決定

1. ~~RSS 的固定清單~~：已確認第 3 節的 6 個。
2. 部署由你從自己的電腦跑 `npm run deploy -w trial`，步驟在 `docs/deploy.md`「本機試用版」。
