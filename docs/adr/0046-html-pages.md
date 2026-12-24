# 0046. 互動頁（隔離的 HTML）

- 狀態：採用
- 日期：2026-11-21
- 相關：設計文件 [2026-11-21-interactive-pages-design.md](../superpowers/specs/2026-11-21-interactive-pages-design.md)（[#211](https://github.com/easylive1989/think-space/pull/211)，2026-11-22）

## 背景

要把本機 skill 產生的互動圖表放進白板與文章，又不能讓它碰到網站。

## 決定與做法

**互動頁（2026-11-21，開發者的要求：在本機跑 Minicharts、Anatomy 這類 skill，把產出用 CLI 或 MCP 放進白板或文章）：**
- 一個自己包好的 HTML 檔（程式裡叫 `HtmlPage`，API `/api/pages`，元素 kind `page`），和影片一樣原樣存、原樣送回：`domain/html-page.ts`（`checkHtmlPage`：最多 5,000,000 bytes `too_large` 413、UTF-8（可以有 BOM）、沒有 NUL、去掉開頭空白是 `<`，不然 `not_html` 415；`htmlPageTitle`：`?title=`、HTML 的 `<title>`、「互動頁」，最多 200 字）、`application/html-page-service.ts`（sha256 一樣的只存一份，再傳回 200 `existing: true`、名稱不改）、檔案在 `FILES_DIR/pages/<id>.html`（`infrastructure/files/html-page-files.ts`）、表 `html_pages`（schema v44）。`POST /api/pages`（只有擁有者，過 `withinQuota`）、`GET /api/pages/<id>/info`（`{ id, title, bytes }`，只有擁有者）、`GET /api/pages/<id>`（`ETag`、`private, max-age=3600`；檔案不在就從 R2 補）。沒有刪除與改名。試用版沒有（404）。
- **隔離（開發者選的「完全不能連外」）**：裡面的 script 照跑，但一律沒有 `allow-same-origin`：白板與文章的 iframe 是 `sandbox="allow-scripts"`、`referrerpolicy="no-referrer"`，`GET /api/pages/<id>` 自己帶 `shared/src/csp.ts` 的 `HTML_PAGE_CSP`（`sandbox allow-scripts`、`default-src 'none'`，script、樣式、圖、字型、`connect-src` 只准 inline、`data:`、`blob:`，`form-action 'none'`、`frame-ancestors 'self'`）與 `Referrer-Policy: no-referrer`，所以直接打開網址也是 opaque origin：拿不到 cookie、localStorage、網站的 API、上層頁面，連不了外網，開不了新視窗、換不了網站的頁面。擋不到的：頁面把自己這個 iframe 導到別的網址（記在 `docs/backlog.md`）。
- 訪客：一律 404（2026-11-27 起沒有公開的白板與文章）。
- 備份與空間：`file_backups` 的 kind `page`（insert trigger，R2 的 `files/pages/<id>.html`，`LocalFiles`、`r2-file-recovery`）；帳號用量加上 `html_pages` 的 bytes。匯出：用到的放在 `互動頁/<名稱>.html`，文章裡的 `![名稱](/api/pages/<id>)` 變成連到它的相對連結，`.excalidraw` 裡是圓角矩形加「互動頁：名稱」、`link` 指到那個檔案，`data.json` 的 `htmlPages`（不含內容）。
- 白板上的互動頁卡：`embeddable`，link `thinkspace://card/<id>`，`customData` 是 `{ kind: "page", page, title, cover? }`，`text` 是名稱（`literalText`，進搜尋）；`shared/src/elements.ts` 的 `buildPageCard`（預設 640×420）、`pageCardContent`，存檔時伺服器用 `domain/page-card.ts` 的 `planPageCards` 蓋成該有的樣子（`page`、`cover` 不是合法 id 的當衝突）。不能共用、不能打字，卡片牆不列。`canvas/PageCardView.tsx`：**一開始不載入 iframe**（封面或 icon、名稱、「開始」、「開新分頁」），按「開始」先 HEAD 確認看得到（不然「找不到這個互動頁」），再換成 iframe，「收起」回去。畫布上沒有新增的入口。
- 文章：markdown 照圖片寫 `![名稱](/api/pages/<id>)`，閱讀檢視、編輯器都畫成 `<iframe class="article-page" sandbox="allow-scripts" loading="lazy">`（寬 100%、高 480px；`cards/markdown.ts` 的 `isPageSrc`，DOMPurify 的 hook 只留這種 iframe、屬性重設）。HTML 文章照舊沒有 iframe。
- CLI：`think page upload <file.html> [--title]`、`think apply` 的 `{"type":"page","file"|"page",title?,cover?|coverFile?,…}`、文章裡指到本機 `.html` 的圖片先上傳成互動頁。MCP：寫入工具 `upload_page`（`{ html, title? }`）、`add_to_space` 的 `{ type: "page", … }`，`read_space`／`think read` 列成 `{ kind: "page", page, title, cover? }`。給 AI 的說明在 `skills/think-space-figures`。畫圖的 skill（Minicharts、Anatomy、開發者自己做的 isometric-explainer）2026-11-22 到 12-10 放在 `.claude/skills/`，2026-12-11 依開發者的要求拿掉了（連 `scripts/skills.sh`）：`.claude/skills/` 只剩專案自己的 `think-space-ui`、`think-space-web`（`cli/test/skills.test.ts` 檢查），`cli/scripts/link-skills.sh` 只連 `skills/`、順便刪掉以前連到它們的連結；要用就自己裝，產出怎麼放照 `skills/think-space-figures`。
- e2e：`npm run e2e -w web -- pages`（開始才載入、頁面裡讀 cookie、打 `/api/spaces`、碰 `parent.document`、連外網都被擋（CSP 回報）、直接打開網址一樣、文章裡的框、拒收的上傳），隱私在 `privacy`、`connector`、`single-owner`（空間滿了）、`perf`（500 元素裡 10 張）、`export`、`trial`。設計見 [docs/superpowers/specs/2026-11-21-interactive-pages-design.md](../superpowers/specs/2026-11-21-interactive-pages-design.md)。
