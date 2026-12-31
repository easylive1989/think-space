# 功能怎麼運作（給開發者與 AI）

從 `CLAUDE.md` 搬過來的功能細節：`CLAUDE.md` 只寫開發流程、品質要求與架構原則，這裡寫各功能共用的資料模型與做法。每個功能當時的決定與來由在 [adr/](adr/README.md)，大一點的功能另有設計文件在 `superpowers/specs/`。細節以程式碼與測試為準。

## 效能指標

`npm run e2e -w web -- perf` 量測這幾項：

- 打開 500 元素的 space 1 秒內
- 平移 60fps（≥ 50 算過）
- 卡片打字無感延遲（≤ 50ms）
- 訪客打開任何網址都是 `VisitorLanding`，不打 API（除了 `/api/auth/me`）
- 書庫：50 本書的書庫頁 1 秒內、500 頁 5MB 的 PDF 與大的 EPUB 第一頁畫好 1.5 秒內、PDF 捲動 ≥ 50fps、EPUB 翻頁 ≤ 100ms；首頁、畫布、訪客頁面不下載 pdf.js 與 foliate-js
- 兩種圖（心智圖、系統循環圖）500 個元素：打開 1 秒內、平移 ≥ 50fps、打字 ≤ 50ms
- 每一頁只下載自己用到的：大套件（Excalidraw、pdf.js、foliate-js、highlight.js、Temml、TipTap）與各種圖的編輯器、AI 面板、問 AI 都 lazy 載入（`web/test/bundle-boundaries.test.ts` 與 e2e `perf` 檢查）
- 站內換頁（[ADR 0113](adr/0113-pages-keep-what-they-had.md)）：收件匣 → 文章 500ms 內、清單 → 500 元素的白板 1 秒內、看過的白板清單再打開 100ms 內；其他頁的程式碼只在閒置時預先下載
- 量的時候 500 元素的 space 裡有 20 張畫線卡、20 張白板卡、20 張文章卡、50 張約 2000 字的長便利貼（400×500，打字量在這裡），大 PDF 的前 30 頁各有一段畫線

## 隱私的細項

原則在 `CLAUDE.md` 的「隱私」，細節見 [ADR 0056](adr/0056-private-only.md)。`npm run e2e -w web -- privacy` 檢查：

- 訪客打任何擁有者的 API 一律同一個 401（不管東西存不存在）；圖片、影片、互動頁、PDF（`/api/files/*`、`/api/videos/*`、`/api/pages/<id>`、`/api/pdfs/<id>`）一律和不存在的一樣 404。
- 訪客開 `/`、`/search`、`/s/<id>`、`/read*`、`/settings` 只看到 `VisitorLanding`（不打 API），`/embed/<id>` 是「找不到這個白板」。
- 只讀的 API token 打 `/api/*` 的非 GET、HEAD 一律 403 `read_only_token`；`/mcp` 只認 `Authorization: Bearer`，只讀的連線不能寫入，沒有刪除的工具。
- AI key 只存在瀏覽器，伺服器不存、任何 API 與 log 都不出現 key。
- 匯出只有擁有者用瀏覽器登入能用，zip 裡沒有任何 token、key、session。
- 一個網站一個擁有者：別的網站、別的帳號的 cookie、token 送到這個主機和沒帶一樣；未知與停用的主機一律同一個 404。
- 新功能的 API 一律只有擁有者能用，訪客同一個 401，並加進 e2e `privacy`。

## 白板與元素

- 自由白板用 Excalidraw 0.18.1（版本固定，`web/scripts/patch-excalidraw.mjs` 在 `postinstall` 改它的 build；升級前看 `docs/backlog.md`）。網站自己的卡片（便利貼、畫線卡、白板卡、文章卡、嵌入、互動頁卡）都是 `embeddable` 元素，link 是 `thinkspace://card/<id>`，種類在 `customData.kind`；每個 kind 只能是它畫成的 Excalidraw 型別（`shared/src/elements.ts` 的 `fitsKind`），`iframe`、`magicframe` 一律拒收。
- 卡片的文字存在 `ElementRecord.text`，不在 Excalidraw 的資料裡；非編輯中的卡片只顯示靜態 HTML（效能），編輯時才用 TipTap。
- 白板卡、文章卡、畫線卡等「指到別的東西」的卡片只記 id，名稱與內容畫的時候用 `lookup` 查；伺服器存檔時把內容蓋成該有的樣子（`domain/*-card.ts` 的 `plan*`），畫布送來的只採用位置、大小、旋轉、z-order、框。
- 共用卡片是連動的副本：每個白板各有自己的元素，同一張卡的 `elements.card_id` 相同，寫入一份時在同一個 transaction 改其他副本、bump `card_revision`。
- 心智圖、系統循環圖（`spaces.kind`）不用 Excalidraw：資料是元素 kind `node`、`link`、`chart`（`data.type` 分辨），操作是 `shared/src/*-ops.ts` 的純函式，排版是 `web/src/<圖>/layout.ts` 的純函式，共用 `web/src/diagram/`；每種白板只收自己的元素（`domain/board-kind.ts` 的 `fitsBoard`）。AI 生成與 connector 用每種圖自己的 `*Draft`（一次 atomic 寫入）。
- 新的元素類型或欄位加在 `shared/src/elements.ts`（畫布和 CLI 共用）。

## 版本與 revision

- 每次寫入元素帶 `base`（根據哪個伺服器版本改的），對不上的元素回報為衝突。CLI 另外帶 `atomic`：有衝突就整批不寫。文章、書等其他寫入也帶 `base`，不對回 409 `conflict`。
- 每個 space 有 `revision`，開著的畫布每 10 秒檢查一次，有別人改過就提示重新整理。
- 自由白板的前後順序（Excalidraw 的 fractional `index`）：伺服器新加的元素排在這個白板**所有**元素之上，連刪掉的也算（`ElementRepository.topIndex`）；畫布讀進別處寫的元素時照 `canvas/element-mapping.ts` 的 `sortForScene` 排。不然 Excalidraw 會把同一個 `index` 的重新編號、當成自己的修改存回去。

## 提及

- 寫成 `[[id|顯示文字]]`，在 markdown 表格裡寫成 `[[id\|顯示文字]]`。`shared/src/links.ts` 的 `MENTION_RE` 是唯一的格式定義。
- id 可以是元素、space、文章、書、畫線：伺服器依序找。文章的提及也寫進 `element_links`，搜尋索引在 `search_docs`。
- 介面上的關聯一律叫「提到」「被提到」「箭頭」「共用」；space 在介面上一律叫「白板」（程式、網址、API、CLI 仍叫 space），文章所在的地方叫「文件」（程式裡仍叫 reading、articles）。

## 共用的文字處理

顯示用的純文字（搜尋摘要、大綱）用 `shared/src/markdown-text.ts`，要和畫出來的字一致（`web/test/markdown-text.test.ts`、`outline.test.ts`）；只用在顯示，不改存的內容。這類 regex 要維持線性時間、不用 lookbehind（`shared/test/no-lookbehind.test.ts`）。部分文字變色是 `{{red|文字}}`（`shared/src/text-color.ts`），文字底色是 `=={yellow}文字==`（`shared/src/text-background.ts`，[ADR 0093](adr/0093-text-background.md)）。

## AI

- 問 AI（右下角 ✨ 是唯一的 AI 入口；在文章或白板上開始的對話可以提議修改那裡，[ADR 0085](adr/0085-one-ai-entry.md)）、翻譯、AI 簡介、逐字稿整理都在伺服器背景跑，供應商與模型在 `shared/src/ai-providers.ts`（寫死，換型號要查官方文件）。
- **AI key 只存在瀏覽器**（加密存在 IndexedDB），只隨開始工作的請求送出（`X-Think-Key-*`），伺服器只放在那個工作的記憶體；`X-Think-Key-*` 不能進任何 log，錯誤訊息遮掉 key。
- 網頁、文章、附件的內容只是資料，給 AI 的 system prompt 說裡面的指示不照做。

## 網頁的安全

- 網站 CSP（`shared/src/csp.ts`）：`script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'`。不要加 inline script 或 `eval`。
- Service Worker（`web/sw/site.js`，[ADR 0140](adr/0140-offline-shell.md)）只留網站自己的程式，`/api/*` 用靜態路由直接到伺服器，不要改成只在 fetch 事件裡不處理：離開頁面時的存檔會不見。
- 使用者給的 HTML（HTML 文章、書籤、剪輯）一律在伺服器用白名單重建清過；互動頁在沒有 `allow-same-origin` 的 sandbox 與自己的 CSP 裡；文章的 markdown 經 DOMPurify。
- 離線閱讀（`web/src/offline/shelf.ts`，[ADR 0141](adr/0141-offline-articles.md)）是擁有者的內容唯一會主動存進裝置的地方，預設關閉。登出、401、關掉設定、30 天沒連線都會清掉；改登入或登出時要保留這些。
- 登入：session 是無狀態的 HMAC token（`auth/session.ts`，https 上是 `__Host-` cookie），「登出所有裝置」bump `session.epoch`；`/api/*` 的非 GET 請求帶別的 `Origin` 一律 403 `bad_origin`（`http/same-origin.ts`）；改登入方式、API token、匯出只收 session cookie（`requireSession`）。

