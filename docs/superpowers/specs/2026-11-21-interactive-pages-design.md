# 互動頁：設計

2026-11-21，依 Paul 的要求：在本機用 Claude Desktop 或 Claude Code 跑 Minicharts（https://april-zhu.com/minicharts）、Anatomy（https://skills.wheresryan.sh/anatomy）這類 skill，再用 think CLI 或 MCP connector 把產出放進白板或文章。

## 兩個 skill 的產出

- **Anatomy**：主要產出是一個自己包好所有東西的 HTML（kit、WebGL 都是頁面裡的 inline `<script type="module">`，沒有 CDN、外部字型），130 KB 到 1.6 MB。也能產出 PNG（`scripts/capture.mjs`）、單獨的 SVG、A4 PDF（`scripts/print.mjs`）。
- **Minicharts**：網站說圖表「在任何瀏覽器打開、可以點」，推測也是帶 script 的 HTML（它的壓縮檔從雲端機器下載不到，沒有看到實際產出）。

## 現在做得到與做不到的

- PNG、SVG 已經可以（`upload_image`、`think file upload`），但是靜態圖片（SVG 也轉成點陣圖）。
- **互動的 HTML 放不進來**：HTML 文章把 script 拿掉；白板的嵌入只收外部網址。這份設計補這一塊。
- PDF 沒有地方放：**這次不做**（Anatomy 本來就能產出 PNG）。

## 互動頁

一個自己包好的 HTML 檔，存成一個檔案（和影片一樣：不解析、不改、原樣送回）。程式裡叫 `HtmlPage`（`domain/html-page.ts`、`application/html-page-service.ts`），API 是 `/api/pages`，元素 kind 是 `page`。

### 隔離（Paul 2026-11-21 選的「完全不能連外」）

頁面裡的 script 照跑，但：

- 一律在**沒有 `allow-same-origin`** 的 sandbox 裡：白板與文章的 iframe 是 `sandbox="allow-scripts"`；`GET /api/pages/<id>` 的回應自己帶 CSP 的 `sandbox allow-scripts`，所以直接打開那個網址也是 opaque origin。頁面拿不到網站的 cookie、localStorage、API，也碰不到上層頁面（`parent.document` 丟錯）。
- 不能連外：回應的 CSP 是
  `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src data: blob:; webrtc 'block'; worker-src data: blob:; frame-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`
  （`shared/src/csp.ts` 的 `HTML_PAGE_CSP`）：`fetch`、外部圖片、字型、script、樣式都載不到；`data:`、`blob:` 不出網路，照樣能用。`frame-ancestors 'self'`：別的網站不能把它放進 iframe。
- 沒有 `allow-popups`、`allow-top-navigation`、`allow-forms`：開不了新視窗、換不了網站的頁面、送不了表單。
- 擋不到的（瀏覽器本身沒有辦法）：頁面把**自己這個 iframe** 導到別的網址（`location = …`、點頁面裡的連結）。那時 iframe 裡是別的網站，就像嵌入；它只帶得走頁面自己的內容（是擁有者自己放進來的），碰不到 Think Space 的任何東西。寫在 skill 說明與 `docs/backlog.md`。
- `Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`。

### 上傳與送出（Task 1）

- `POST /api/pages?title=<名稱>`：body 就是 HTML（只有擁有者，訪客同一個 401；過 `withinQuota`）。規則（`domain/html-page.ts`）：
  - 最多 5,000,000 bytes（`HTML_PAGE_MAX_BYTES`，Anatomy 最大的範例 1.6 MB），超過 413 `too_large`。
  - 要是 UTF-8（可以有 BOM）、沒有 NUL、去掉開頭空白後是 `<` 開頭，不然 415 `not_html`。
  - 名稱：`title` 參數（trim，最多 200 字），沒有就用 HTML 的 `<title>`，再沒有是「互動頁」。
  - 同一個檔案（sha256）只存一份：再傳回 200 `{ existing: true }` 與原本那份（名稱不改）。新的 201。
  - 回 `{ id, title, bytes, existing }`。
- 檔案在 `FILES_DIR/pages/<id>.html`（`infrastructure/files/html-page-files.ts`），表 `html_pages`（schema v44：`id`、`title`、`bytes`、`sha256`、`created_at`）。
- `GET /api/pages/<id>`：上面的 CSP 與 header、`ETag`（sha256）、`Cache-Control: private, max-age=3600`。訪客只拿得到公開的（見下面），其他和不存在一樣 404。檔案不在磁碟上時從 R2 補。
- **公開**（`isPublic`，`infrastructure/sqlite/html-page-store.ts`）：公開白板上有沒刪除的 `page` 元素指到它，或公開文章的內文裡有 `/api/pages/<id>)`、`/api/pages/<id> `。隱藏、刪除、沒用到、不存在的一律同一個 404。
- 備份：`file_backups` 的 kind `page`（insert trigger），R2 的 `files/pages/<id>.html`；`LocalFiles`、`r2-file-recovery` 加上它。
- 空間：帳號用量加上 `html_pages` 的 bytes。
- 匯出：用到的互動頁放在 `互動頁/<名稱>.html`（`PathBook` 處理重名）；文章裡的 `![名稱](/api/pages/<id>)` 換成連到它的相對連結；`.excalidraw` 裡的互動頁卡和其他卡一樣是圓角矩形加名稱，`link` 指到那個檔案；`data.json` 多 `htmlPages`（id、名稱、bytes，不含內容）。
- 沒有刪除（和圖片、影片一樣，刪掉元素或改文章不刪檔案）。
- 試用版：`trial/src/app.ts` 不接 `/api/pages`（照舊 404）。

### 白板上的互動頁卡（Task 2）

- 元素 kind `page`（`ELEMENT_KINDS`、`WRITABLE_ELEMENT_KINDS`、`fitsKind` 是 `embeddable`）：link `thinkspace://card/<id>`，`customData` 是 `{ kind: "page", page: <互動頁 id>, title: <名稱>, cover?: <圖片 file id> }`，`text` 是名稱（跳脫 `[[`、`{{`，所以進搜尋，搜得到名稱）。`shared/src/elements.ts` 的 `buildPageCard`（預設 640×420），畫布與 CLI 共用。
- 伺服器存檔時蓋成該有的樣子（`domain/page-card.ts`）：`page`、`cover` 不是合法 id 的當衝突擋掉；`title` trim、最多 200 字；`text` 由 `title` 產生。不檢查互動頁在不在（不在就畫成「找不到這個互動頁」）。
- 不能共用、不能打字。可以移動、改大小、旋轉、放進框、刪除。卡片牆不列。
- 畫法（`canvas/PageCardView.tsx`，和 `EmbedView` 一樣由畫布畫）：**一開始不載入 iframe**（500 元素 1 秒內）：有封面就是封面圖（`thumb`、lazy），沒有就是灰底與互動頁 icon；下面一行名稱，中間一個「▶ 開始」。按了才換成 `<iframe src="/api/pages/<id>" sandbox="allow-scripts">`；右上角「在新分頁開」。訪客一樣（公開白板）。互動頁不存在或看不到時寫「找不到這個互動頁」、沒有開始。
- 封面：公開白板上的互動頁卡的 `cover` 圖訪客拿得到（`file-store.ts` 的 `isPublic` 多一個查詢），其他的照舊 404。
- 畫布上沒有新增的入口（這次的入口是 CLI 與 MCP）；`think read`、`read_space` 列成 `{ kind: "page", page, title }`。

### CLI 與 MCP（Task 3）

- CLI：`think page upload <file.html> [--title <名稱>]`（印 `{ id, title, bytes, existing, markdown }`）；`think apply` 的 `{"op":"add","type":"page","page":<id>,"title"?, "cover"?, x, y, w?, h?}`（沒給 `title` 用互動頁的名稱）；`think article create|update` 的 markdown 裡 `![名稱](./fig.html)` 指到本機的 `.html`，先上傳再換成 `/api/pages/<id>`（和本機圖片一樣，讀不到就整個不寫）。
- MCP：寫入工具 `upload_page`（`{ html, title? }`，回 `{ id, title, bytes, markdown }`）；`add_to_space` 收 `{ type: "page", page, title?, cover?, x, y, width?, height? }`；只讀的連線呼叫被拒絕。說明寫：大的檔案請用 CLI（MCP 的參數要整個寫出 HTML）。
- 需要一個 `GET /api/pages/<id>/info`（`{ id, title, bytes }`，只有擁有者，訪客同一個 401），給 CLI 與 MCP 放卡片時拿名稱、確認互動頁存在。

### 文章裡的互動頁（Task 4）

- markdown 照圖片寫 `![名稱](/api/pages/<id>)`；閱讀檢視、編輯器、訪客的公開文章都畫成 `<iframe class="article-page" src="/api/pages/<id>" sandbox="allow-scripts" loading="lazy" title="名稱">`（`cards/markdown.ts` 的 `isPageSrc`，和 `isVideoSrc` 一樣只認這個格式；sanitize 只放行這種 iframe）。高 480px、寬 100%。
- HTML 文章（`format: "html"`）照舊拿掉 iframe，不支援。

### skill 說明（Task 5）

- `skills/think-space-figures/SKILL.md`：跑完 Minicharts、Anatomy（或任何產出單一 HTML、PNG、SVG 的 skill）之後怎麼放進來：先確認是單一檔案、不連外（有外部字型、CDN 的要先內嵌，不然載不到）；HTML 用 `think page upload` 或 `upload_page`，PNG 用 `think file upload` 或 `upload_image` 當封面；放上白板或寫進文章的範例。

## 不做

- PDF。
- 畫布上新增互動頁的按鈕、拖 `.html` 進畫布。
- 互動頁的刪除、改名（名稱存在卡片上，改卡片就好）。
- 文章裡互動頁的高度設定。

## 測試

- 單元：`domain/html-page.ts`（大小、`not_html`、BOM、名稱來源）；`html-page-service`（重複上傳）；`html-page-store` 的 `isPublic`；`http` 的上傳、送出的 header、訪客 404；`page-card`；`buildPageCard`；export；CLI 與 MCP 的工具；`markdown.ts` 的 `isPageSrc` 與 sanitize。
- e2e：新情境 `npm run e2e -w web -- pages`：
  1. 用 CLI 上傳帶 inline module script 與 WebGL canvas 的 HTML，放上白板。打開白板時只有封面（沒有 iframe），按「開始」才載入，裡面的 script 有跑。
  2. 頁面裡讀 cookie、打 `/api/spaces`、碰 `parent.document` 都失敗，連外網的 fetch 也被擋（頁面自己把結果寫在畫面上，由測試讀）。
  3. 直接打開 `/api/pages/<id>`，頁面一樣在 sandbox 裡（`origin` 是 `null`、讀 cookie 丟錯）。
  4. MCP 用 `upload_page` 加 `add_to_space` 放上白板。只讀的連線被拒絕、什麼都不建。（在 `connector` 情境）
  5. 在文章裡放互動頁，閱讀檢視和編輯器都畫成 iframe，存檔後重新打開還在。
  6. `privacy`：公開白板或公開文章用到的頁面，訪客看得到；隱藏的、沒用到的、不存在的同一個 404。
  7. 超過 5 MB 或不是 HTML 的上傳被拒絕；帳號空間滿了 413（`accounts`）。
  8. `perf`：500 元素的白板放 10 張互動頁，打開仍在 1 秒內。
  9. `export`：zip 裡有 `互動頁/<名稱>.html`。
  10. `trial`：試用版的 `/api/pages` 是 404。
