# HTML 文章，拿掉每日新聞看板（2026-11-18）

Paul 的要求：拿掉導覽列的「新聞」；每天的新聞改成閱讀區「新聞」資料夾裡的一篇文章，格式是 HTML、用 HTML 顯示，HTML 不能執行任何 JavaScript；產新聞的 skill 改成產生 HTML 上傳。

討論後（thread「支援 HTML 文章並拿掉新聞看板」）：**Think Space 只知道「使用者上傳了一篇 HTML 文章」，不知道它是新聞**。資料夾要放哪、同一天要不要覆蓋、樣式長怎樣，都是新聞 skill 自己用一般的文章指令決定。

## 拿掉每日新聞看板

- 拿掉 `/news`、`/news/<日期>` 頁面（`web/src/news/`）、導覽列的「新聞」、統計首頁的「今天的新聞」連結與 `StatsOverview.newsToday`。
- 拿掉 `/api/news*`、`NewsService`、每小時的 `NewsService.prune`、`think news …`、MCP 的 `read_news`、e2e 的 `news` 情境。
- `news_items` 表留著不動、沒有人讀寫（migration 只能往後加）。這一週的舊新聞不轉檔，就不見了（Paul 同意）。
- `shared/src/news.ts` 裡台北日期的工具（`newsDayOf`、`isNewsDay`、`shiftNewsDay`，統計、文章發佈日期也在用）搬到 `shared/src/days.ts`，改名 `taipeiDayOf`、`isDay`、`shiftDay`。

## HTML 文章

- `ArticleRecord.format?: "html"`（沒有就是 markdown），SQLite `articles.format`（schema v41，`NULL` 是 markdown）。**格式在建立時決定，之後不能改**。
- 建立：`POST /api/articles` 帶 `format: "html"`，`body` 是 HTML；`think article create [<標題>] --html --file x.html`（或 `--stdin`）。沒給標題時依序用 HTML 的 `<title>`、第一個 `<h1>`，都沒有就是「未命名」。
- 修改：`PATCH /api/articles/<id>` 帶 `body`（一樣帶 `base`，版本不對 409），HTML 文章的 `body` 一樣先清過；`think article update <文章> --base <v> --file x.html`。
- 網頁上沒有建立 HTML 文章的入口，Claude connector 也不能建（`edit_article` 改 HTML 文章回錯誤）；之後要再加。

### 清理（伺服器，存之前）

`infrastructure/web/html-clean.ts` 的 `cleanHtml`（linkedom 解析，照 `svg-clean.ts` 的做法用白名單**重建**，不是在原本的 DOM 上刪），在 `parse-worker.ts` 裡跑（大的 HTML 不卡住伺服器）。use case 只認得 `application/html-cleaner.ts` 的 `HtmlCleaner`。

- 標籤白名單（段落、標題、清單、表格、`a`、`img`、`figure`、`details` 等文字與排版用的）；`script`、`style`（另外處理）、`iframe`、`object`、`embed`、`form` 與表單元件、`link`、`meta`、`base`、`svg`、`math`、`template`、`noscript`、`audio`、`video`、`canvas` 連內容一起拿掉；其他不認得的標籤拿掉標籤、留下內容。
- 屬性白名單：`class`、`id`、`style`、`title`、`lang`、`dir`、表格的 `colspan` 等、`img` 的 `src`／`alt`／`width`／`height`、`a` 的 `href`；`on*` 與其他的都拿掉。
- 網址：`a` 只留 `http(s):`、`mailto:`，一律 `target="_blank" rel="noopener noreferrer"`；`img` 只留 `http(s):`、站內的 `/api/files/…`、`data:image/…`，加 `loading="lazy"`、`referrerpolicy="no-referrer"`。
- CSS：`<style>`（`head`、`body` 裡的都收）與 `style` 屬性保留，但拿掉 `@font-face`（不載外部字型）；有 `@import`、`expression(`、`javascript:`、`-moz-binding`、`behavior:`、反斜線跳脫或 `</style` 的整段丟掉。
- 存下來的是 `<style>…</style>`（零到多段）接著 `body` 的內容（不是整份文件）。清過的大小照文章的上限（`ARTICLE_BODY_MAX_BYTES`）。

### 顯示（瀏覽器）

`reader/HtmlArticleView.tsx`：`<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc=…>`，**沒有 `allow-scripts`**，所以就算清理漏了也不會跑 script；`srcdoc` 的 iframe 還繼承網站的 CSP（`script-src 'self'`），是第三層。外面包 `<base target="_blank">` 與 `<meta charset>`。網站的 CSS 碰不到裡面，裡面的也碰不到網站。iframe 的高度跟著內容（同源，網頁量 iframe 的文件高度、`ResizeObserver` 跟著圖片載入變），整頁一起捲，沒有框中框的捲軸。

閱讀頁上 HTML 文章只能看：工具列沒有「編輯」「翻譯」「產生逐字稿」、公開／隱藏、「來源網址…」「發佈日期與摘要…」；有「移到資料夾…」「複製連結」「刪除」。沒有畫線（選字不跳選單）、沒有大綱。

### 其他

- 搜尋：索引與搜尋結果的摘要用 HTML 的文字（`shared/src/html-text.ts` 的 `htmlText`：拿掉 `<style>` 與標籤、還原 entity；只用在清過的 HTML）。
- 提及：HTML 文章裡的 `[[…]]` 不算提及（`element_links` 不寫）；別人可以提及它。
- 公開：HTML 文章不能公開（`PATCH` 帶 `isPublic: true` 回 409 `html_article`）；訪客 `GET` 和隱藏的文章一樣 404。
- 翻譯：`POST …/translate`、`PUT …/translation` 對 HTML 文章回 409 `html_article`。
- 統計：HTML 文章的新增與修改不記活動（`note_new`、`article_edit`），總量的文章也不算它。

## 新聞 skill

`skills/think-space-news`：AI 照舊挑新聞、寫摘要（JSON），`scripts/daily-news.mjs` 用固定的報紙樣板產生 HTML（`render-news-html.mjs`，手機可讀），找或建頂層的「新聞」資料夾（`think folders`／`think folder create`），找當天標題的文章就 `think article update --base`、沒有就 `think article create --html`。Paul 的 Mac 要更新腳本後才會用新的流程。

## e2e

新情境 `article-html`：

1. 用 API 建一篇 HTML 文章，在閱讀區打開，看到排好的樣子（`<style>` 的樣式、外部圖片）。
2. `<script>`、`onerror`、`javascript:` 連結、`<iframe>` 都沒有執行（頁面上的旗標沒被改、沒有 dialog），讀回來也已經被清掉。
3. 連結在新分頁開。
4. 沒有「編輯」「翻譯」「畫線」「公開」，可以刪除、移到資料夾。
5. 全域搜尋搜得到 HTML 裡的文字，搜不到標籤與屬性。
6. 手機寬度下照樣可讀、沒有橫向捲軸。
7. 用 API 換掉內容後，畫面上看到新的內容。

改既有的：刪掉 `news`；`privacy` 拿掉新聞、加上訪客拿不到 HTML 文章；`stats`、`perf` 拿掉新聞。
