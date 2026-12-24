# 電子書閱讀器（書庫）設計

日期：2026-10-31　狀態：已實作（2026-10-31）；與實作不同的地方已改在本文

## 目標

在 Think Space 加一個「書庫」：上傳 PDF 與 EPUB，在網站裡讀，讀到的段落可以「送到 space」變成便利貼，便利貼上的提及點了會打開那本書、跳到那段。和現有的閱讀區（文章、筆記、RSS）分開，閱讀區不改名、不改內容。

**最在意效能**：書庫和閱讀器不能拖慢任何既有頁面（尤其訪客），打開一本書要快、捲動與翻頁要順。

不做（第一版）：螢光筆標註（highlight）、OCR（掃描版 PDF 沒有文字層就不能選取與搜尋）、全域搜尋搜到書的內文、think CLI、書庫資料夾、PDF 深色模式、MOBI／AZW 等其他格式、超過 5MB 的檔案。

## 與使用者確認過的決定

| 題目 | 決定 |
|---|---|
| 格式 | PDF 與 EPUB 都做，先 PDF，再 EPUB（同一個 PR） |
| EPUB 怎麼讀 | 保留原書，用專門的 EPUB 閱讀器（foliate-js），不轉成文章 |
| 放哪裡 | 新的「書庫」區（`/books`），和閱讀區分開；閱讀區不改名 |
| 書庫長怎樣 | 像首頁書架，一格一本：封面、書名、讀到幾 %；依最近讀的排序；不做資料夾 |
| 誰看得到 | 只有擁有者；訪客打 `/api/books*`、`/api/passages*` 一律同一個 401 |
| 檔案大小 | 單檔最多 5MB（Notion 免費方案單檔上限），超過直接拒絕並說明原因；掃描版 PDF 常超過，接受 |
| Notion | 書（含檔案與封面）同步到 Notion，從 Notion 能完整重建 |
| 第一版功能 | 目錄、頁碼跳轉、縮放（PDF）、記住讀到哪（跨裝置）、書內搜尋、選取文字「送到 space」（點提及跳回那段） |
| 提及與搜尋 | 書可以被 `[[` 提及；全域搜尋搜得到書名（不搜內文）；書有「被提到」 |
| EPUB 版面 | 左右翻頁（手機滑動、桌機方向鍵），可調字級、深色模式 |
| 刪書 | 和文章一樣，確認後刪除（軟刪除），Notion 那邊一起移到垃圾桶 |
| 上傳方式 | 只有網頁：按鈕＋把檔案拖進書庫；不做 CLI |
| 之後的擴充 | 書和文章之後可能要「highlight 一段文字變成卡片」：先預留（見「摘錄」），不實作 |
| 網站 CSP | 整個網站的 HTML 加 `Content-Security-Policy`，只准跑網站自己的 script（見「安全」） |
| 直排的書 | 照書本身的排法（直排就由右往左翻），不提供切換 |
| 手機看 PDF | 預設符合螢幕寬度；雙指縮放；另有放大、縮小按鈕 |
| 首頁「最近」 | 最近讀過的書也放進去，依最後閱讀時間和 space、文章混排（2026-10-31 首頁的「最近」整個拿掉了） |
| 導覽列 | 「收件匣、閱讀、書庫、Space、搜尋」；手機打開書時全螢幕、隱藏分頁列，點畫面中間叫出工具列 |

## 實作順序（同一個 PR，合併前問）

原本打算拆成兩個 PR，使用者要求依序做完再一起看，所以是同一個分支、同一個 PR，分兩段做：

- **A：書庫＋PDF**：資料、上傳、檔案、Notion、提及與搜尋、書庫頁、PDF 閱讀器、送到 space、CSP、e2e（含 perf、privacy）。
- **B：EPUB**：上傳 EPUB、foliate-js 閱讀器（翻頁、字級、主題、直排）、EPUB 的摘錄與跳轉、e2e。

## 資料模型

```ts
// shared/src/model.ts
type BookFormat = "pdf" | "epub";

interface BookRecord {
  id: string;                 // UUID，和 space、文章一樣，提及的 id 不會撞
  title: string;              // 上傳時從檔案的 metadata 取（沒有就用檔名），可以改名
  author?: string;
  format: BookFormat;
  bytes: number;
  sha256: string;             // 同一個檔案只存一本；也是檔案的 ETag
  coverFileId?: string;       // 封面圖（現有的 files：display＋thumb webp）
  progress?: BookProgress;    // 讀到哪
  readAt?: number;            // 最後一次記錄進度的時間；書庫依它排序
  version: number;            // 只有改名會 +1（帶 base，對不上回 409）
  createdAt: number;
  updatedAt: number;          // 改名、換封面
}

/** 只存位置，不存內容 */
type BookLocator =
  | { kind: "pdf"; page: number; offset?: number }   // page 從 1 起；offset：那頁捲到哪（0–1）
  | { kind: "epub"; cfi: string };                  // EPUB CFI

interface BookProgress { locator: BookLocator; fraction: number }  // fraction 0–1，顯示「讀到 n%」

/** 摘錄：書（之後也可以是文章）裡的一段文字與位置 */
interface PassageRecord {
  id: string;                 // UUID；送到 space 的引文提及的就是這個 id
  docId: string;              // 哪本書（之後：哪篇文章）
  docKind: "book";            // 之後加 "article"
  locator: BookLocator;       // 文章之後用自己的 locator 類型
  quote: string;              // 引文（最多 2000 字，和 buildQuoteCard 一樣）
  where: string;              // 位置的文字：「p.12」或 EPUB 的章節名稱，用來組提及的名稱
  createdAt: number;
}
```

SQLite（migration v16）：

```sql
CREATE TABLE books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, format TEXT NOT NULL, bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL, cover_file_id TEXT, progress TEXT, read_at INTEGER, version INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX books_by_sha ON books(sha256) WHERE deleted = 0;
CREATE TABLE passages (
  id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, doc_kind TEXT NOT NULL, locator TEXT NOT NULL,
  quote TEXT NOT NULL, location_label TEXT NOT NULL, created_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX passages_by_doc ON passages(doc_id) WHERE deleted = 0;
```

### 為什麼要「摘錄」

提及的格式（`MENTION_RE`）只有 id，沒地方放「第幾頁」。與其改所有地方共用的提及格式，不如讓「書裡的一個位置」本身有 id：

- 送到 space 時先建一筆摘錄，便利貼寫 `[[摘錄 id|書名 p.12]]`（提及顯示的名稱用書的最新名稱即時組出來，改書名會跟著變）。
- 點提及 → 開 `/books/<書 id>?at=<摘錄 id>` → 跳到那頁（EPUB 是那個 CFI）並標示那段文字。
- **之後的 highlight**：就是在書裡把這本書的摘錄畫出來，「變成卡片」就是現在的送到 space。文章也一樣（`doc_kind = "article"`，locator 用文字位置）。到時只要加欄位（例如顏色、是否顯示為 highlight），不用改資料流。
- 這次摘錄不能刪、不能改（沒有畫面需要）；書刪了，摘錄的提及顯示「已刪除」。
- 送到 space 是兩次寫入（建摘錄、寫便利貼），第二次失敗會留下沒被提及的摘錄，無害。

## 檔案

- 存在 `FILES_DIR/books/<書 id>.<pdf|epub>`，寫入先寫暫存檔再改名（同 `file-store.ts`）。書的檔案不會換，所以：
  - `GET /api/books/:id/file`：`ETag` 用 sha256；`Cache-Control: private, max-age=31536000, immutable`（第二次打開完全不用下載）；支援 `Range`（pdf.js 只拿需要的部分），從磁碟串流，不整個讀進記憶體。
  - `Content-Type: application/octet-stream`、`Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`：直接開這個網址只會下載，不會在網站的網域裡被瀏覽器畫出來。
- 本機檔案不見時（例如換機器），跟圖片一樣從 Notion 下載回來（`file-recovery.ts` 加上書與書的封面）。
- 刪書不刪磁碟上的檔案（和刪 space 不刪圖片一樣）。

## 上傳（伺服器不解析書）

解析 PDF／EPUB 很吃 CPU，放在伺服器會卡住其他人（訪客），所以**全部在瀏覽器做**，伺服器只做便宜的檢查：

1. 瀏覽器：選檔或拖進書庫 → 先檢查大小（> 5MB 直接提示，不上傳）與副檔名。
2. 瀏覽器：lazy 載入 pdf.js（EPUB：foliate-js）打開檔案，拿書名、作者，畫封面（PDF 第一頁畫成約 600px 寬；EPUB 內附的封面圖），轉成 webp。打不開就提示「這個檔案打不開」，不上傳。
3. `POST /api/books`（`multipart/form-data`：`file`、`title`、`author?`、`cover?`）。伺服器：
   - 檔案 ≤ 5,000,000 bytes（比 Notion 的 5MiB 留一點空間），整個請求 ≤ 7MB，超過 413。
   - 用開頭的位元組判斷格式：PDF 要 `%PDF-`；EPUB 要 zip 開頭（`PK\x03\x04`），第一個檔案是 `mimetype`、內容 `application/epub+zip`。不符合 415 `unsupported_book`。
   - 算 sha256；同一個檔案已經有一本（沒刪的）就回那本（`{ existing: true, book }`，200），不重複存；書庫的上傳列顯示「已經在書庫裡了（「書名」）」和「打開」。
   - 封面走現有的 `processImage`（sharp），存進 `files`；封面壞掉不擋上傳，只是沒有封面。
4. 書沒有封面時（上傳時畫失敗、或從舊資料來），閱讀器畫好第一頁後自動補一張（`PUT /api/books/:id/cover`）。

## 讀到哪（進度）

- 閱讀器在位置改變後 3 秒記一次（`PUT /api/books/:id/progress`，`{ locator, fraction }`），離開頁面時用 `fetch(..., { keepalive: true })` 補最後一次。
- **不做版本檢查**，最後寫的為準：進度不是內容，兩台裝置同時讀時互相蓋掉也不會掉資料。打開書時用伺服器上的進度。
- 只動 `progress`、`read_at`，不動 `version`、`updated_at`。
- **從提及打開摘錄只是看一下**：書停在摘錄那頁時不記進度，讀到哪維持原樣；從那頁翻走（PDF 換頁、EPUB 翻頁）之後才照常記（`ReaderLocation.atPassage`，EPUB 用 `pageShows` 比對 CFI；foliate-js 排版時先報的空白頁不算翻走）。
- PDF 的 `fraction` 用畫面頂端，捲到最底（`atEnd`）時算 1，短的書才會「讀完了」。
- 也同步到 Notion（屬性 `Progress`、`Read At`），但只更新屬性，不重傳檔案（見 Notion）。outbox 會合併同一本書的多次寫入。

## 領域層與 use case

- `domain/book.ts`：`newBook`、`renameBook(current, title, base, now)`（版本不對回衝突）、`recordProgress`、`setCover`、`bookFormatOf(bytes)`（看開頭判斷格式）、`BOOK_MAX_BYTES`、`fitsLocator`（locator 驗證：頁碼是正整數、CFI 長度上限）。
- `domain/passage.ts`：`newPassage`（引文裁到 2000 字、`where` 長度上限）、`passageLabel(書名, where)`：PDF 的頁碼是 `書名 p.12`，EPUB 的章名是 `書名 · 第 2 章`（實作放在 `shared/src/links.ts`，畫面送到 space 時也用它組提及）。
- `domain/viewer.ts`：`canSeeBook = (viewer) => viewer === "owner"`。
- `domain/repositories.ts`：`BookRepository`、`PassageRepository`；存檔時排進 outbox（`book`、`passage`）。書不進搜尋索引（`search_docs`）：書不多，全域搜尋直接讀 `books` 表比對書名與作者（同 space 名稱的做法），不搜內文。
- 檔案的讀寫放 `infrastructure/files/book-files.ts`（`BookFiles` 介面在 application 層），use case 不碰檔案系統。
- `application/book-service.ts`：`list`、`get`、`upload`、`rename`、`setCover`、`recordProgress`、`delete`、`createPassage`、`getPassage`、`relations`。

## HTTP（全部 `requireOwner`，訪客同一個 401）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/books` | 清單（含進度與封面 id），最近讀過或剛加入的在前（`COALESCE(read_at, created_at) DESC`）：剛上傳的書排第一 |
| POST | `/api/books` | 上傳（見上）→ 201 `{ existing: false, book }`；同檔案 200 `{ existing: true, book }` |
| GET | `/api/books/:id` | 一本書 |
| PATCH | `/api/books/:id` | `{ base, title }`；版本不對 409 `{ error: "conflict", version }` |
| PUT | `/api/books/:id/progress` | `{ locator, fraction }` → 204 |
| PUT | `/api/books/:id/cover` | 圖片本體（同 `/api/files`）→ 200 書 |
| DELETE | `/api/books/:id` | 204 |
| GET | `/api/books/:id/file` | 檔案（Range、ETag、immutable） |
| GET | `/api/books/:id/relations` | `{ book, mentionedBy }`，給閱讀器的「被提到」 |
| POST | `/api/books/:id/passages` | `{ locator, quote, where }` → 201 摘錄 |
| GET | `/api/passages/:id` | 一筆摘錄（跳轉用） |

重建（rebuild）時寫入的路徑和其他地方一樣唯讀。

## 提及、被提到、搜尋

- `TargetKind` 加 `"book"`。新的摘要：`BookSummary { status: "ok"; id; kind: "book"; bookId; label; format }`。`id` 是書的 id 或摘錄的 id：摘錄的 `label` 是 `書名 p.12`，書的 `label` 是書名。前端用 `bookId` 開 `/books/<bookId>`，`id !== bookId` 時加 `?at=<id>`。
- `relations.ts` 的 `target(id)`：元素 → space → 文章 → 書 → 摘錄。訪客對書與摘錄一律 `unseenSummary`（`private`），和不存在的 id 完全相同。書已刪除時，書與它的摘錄都是 `deleted`。
- 書的「被提到」：提到這本書，或提到它任何一筆摘錄的卡片與文章（`element_links.to_id IN (書 id, 摘錄 id…)`）。
- `[[` 候選（`searchTargets`）：書名符合的書排在文章之後、卡片之前。摘錄不列。
- 全域搜尋：`SearchResult` 加 `books: BookHit[]`（只有擁有者；訪客 SQL 根本不查），比對書名與作者。搜尋結果與搜尋框多一區「書」。
- 前端：提及標籤加 `mention-book`；`mention-view.ts`、`SearchResults.tsx`、關聯面板等用 `kind` 分辨的地方都要加 `"book"`。

## Notion

- `SCHEMA_VERSION` 升到 9，新資料庫：
  - 「Think Books」：Name、Book ID、Format、Author、Bytes、SHA256、File（檔案）、Cover（封面 webp）、Progress（JSON）、Read At、Version、Created、Updated。
  - 「Think Passages」：Name（引文開頭）、Passage ID、Doc ID、Doc Kind、Locator（JSON）、Quote、Where、Created。
- **檔案只上傳一次**：建立頁面時（或記錄的附件和現在的不同時）才上傳書檔與封面，之後改名、記進度只更新屬性（同圖片元素的 `getAttachedFile` 做法）。否則每次記進度都會重傳 5MB。
- 全部重建的順序：groups → folders → feeds → spaces → articles → books → passages → elements。書的檔案與封面在重建時下載；下載失敗書照樣列出，打開時再從 Notion 補（file recovery）。

## 前端

- 路由：`/books`（`BooksPage`）、`/books/:bookId`（`BookReader`），都 lazy 載入；`BookReader` 再依格式 lazy 載入 `PdfReader`（pdf.js）或 `EpubReader`（foliate-js），兩個是分開的 chunk。
- 導覽：`AppRibbon`、`AppTabBar`、`areas.ts` 加「書庫」（新圖示）。手機上閱讀器全螢幕、不顯示分頁列（`shellOf`，同畫布）。
- 首頁「最近」（`recent.ts`）：加 `{ kind: "book", at: readAt }`。
- **書庫頁**：網格，一格一本（封面 thumb 用 `loading="lazy"`，沒有封面時用書名做的色塊）、書名、作者、讀到 n%。「上傳」按鈕，或把檔案拖到頁面上；上傳中顯示進度；`⋯` 選單：改名、刪除。書庫頁**不載入** pdf.js／foliate-js，只有上傳時才載入。
- **閱讀器（共用外框）**：上方工具列：← 書庫、書名、目錄、書內搜尋、被提到、（PDF）頁碼與縮放／（EPUB）字級與主題。目錄與被提到在桌機是右側欄、手機是抽屜。手機點畫面中間顯示或藏起工具列。
- **PDF（pdfjs-dist，版本固定）**：
  - 用 pdf.js 的 `PDFViewer`（`pdfjs-dist/web/pdf_viewer.mjs`）：只畫看得到的頁（加前後緩衝），文字層讓你能選取與搜尋；`PDFFindController` 做書內搜尋；`PDFLinkService` 讓目錄與書內連結能跳。
  - 選項：`cMapUrl`／`standardFontDataUrl`／`wasmUrl`／`iccUrl` 指向網站自己的 `/assets/pdfjs-<版本>/`（**中文 PDF 需要 cMaps**，不然字會是空白）、`enableXfa: false`（`web/src/books/pdfjs.ts`）。這些檔案由 Vite plugin（`web/vite-pdfjs-assets.ts`）在開發時從 `node_modules/pdfjs-dist` 直接回應、build 時寫進 `web/dist/assets/`，跟其他 assets 一樣永久快取，不複製進原始碼。
  - pdf.js 6 已經沒有 `enableScripting`、`isEvalSupported`：PDF 的 JavaScript 只有給 `PDFViewer` 一個 scripting manager 才會跑，我們不給；pdf.js 6 也不再用 `eval`，CSP 下正常。
  - **書檔整個串流下載，不只抓需要的 Range**（原本打算 `disableAutoFetch`＋`disableStream`）：頁面散在整個檔案裡（扁平的 page tree）的 PDF，pdf.js 打開時要讀每一頁的 page 物件，一段 64KB、一段 64KB 地抓會來回很多次。perf 的 500 頁、4.8MB PDF：只抓 Range 時第一頁本機 1.3 秒、加網路延遲 6.3 秒；整個串流（pdf.js 照樣先用 Range 拿第一頁要的部分）本機 0.97 秒、加延遲 3.6 秒。書檔最多 5MB、永久快取，整個下載沒有關係。
  - 縮放：預設符合寬度；按鈕放大縮小；手機雙指縮放（縮放中先用 CSS transform 預覽，放開才重畫，保持流暢）。
  - 頁碼輸入框跳頁；目錄來自 `getOutline()`。
- **EPUB（foliate-js，版本固定）**：`<foliate-view>`，`flow: paginated`（桌機最多兩欄、手機一欄）；字級與主題（亮、米色、暗）存在 localStorage；直排的書照書本身排；進度來自 `relocate` 事件（`fraction`、`cfi`）。實作時的細節：
  - zip 由我們自己開（`books/epub-book.ts`，只收 EPUB，不讓 foliate-js 猜格式），zip.js 不用 worker（CSP 不准 `blob:` worker）。foliate-js 沒有型別，`books/foliate-js.d.ts` 只寫用到的部分。
  - 字級與主題在工具列的「Aa」：字級 80–200%（`html { font-size: N% !important }`），米色、暗色蓋掉書的文字與背景色；頁面周圍用 foliate-js 的 `--theme-bg-color` 畫成同一個顏色。
  - 翻頁：鍵盤（←→ 照書的方向、↑↓、PageUp/Down、空白鍵）、滾輪與觸控板（一次手勢翻一頁）、桌機兩側的箭頭、手機點左右三分之一或滑動。foliate-js 翻頁時（和之後 100ms）會丟掉新的要求，所以閱讀器排隊、留最後一個。
  - 書內搜尋不用 foliate 的 `search()`（它用紅框標出所有結果，也不給「第幾個」）：用它的 `searchMatcher` 一章一章找，結果用 overlayer 畫成黃色，目前的那個是橘色，從目前位置之後的第一個開始。
- **送到 space**：選取文字出現「送到 space」（沿用 `SendToSpaceDialog`，改成可以給書用）：建摘錄 → 用 `buildQuoteCard` 建便利貼，提及摘錄。PDF 文字層選到的字會把中文字之間的換行拿掉。
- **跳到摘錄**：`?at=<摘錄 id>` → 讀摘錄（不是這本書的摘錄就當沒有）→ PDF 捲到那頁並用 find 標出引文（先找整段第一段，找不到再找開頭 24 個字）；打開後用 `history.replaceState` 拿掉 `?at=`，重新整理或之後回來就從讀到的地方開；EPUB `goTo(cfi)` 並用 overlayer 標出那段。

## 安全

- **EPUB 可以夾 JavaScript。** foliate-js 用同網域的 `blob:` iframe 顯示書的內容，而且因為 WebKit 的 bug，iframe sandbox 必須允許 script，等於沒有 sandbox；作者在 README 明說一定要用 CSP 擋掉 script。現在網站沒有 CSP，一本惡意 EPUB 能用擁有者的登入呼叫所有 API。
- 做法：`static-routes.ts` 回傳 HTML 時加 `Content-Security-Policy: script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'`。`blob:` iframe 會繼承這個 CSP，書裡的 `<script>`、`onload=` 等都不會執行。`'wasm-unsafe-eval'` 給 pdf.js 的影像解碼器與 Excalidraw 的字型處理用。只限制 script，不限制 style、圖片、iframe（YouTube 嵌入不受影響）。
- 跑全部 e2e 確認沒有東西壞掉；萬一 Excalidraw 需要更寬的設定，改成只有書庫頁面的 HTML 加 CSP，並讓進出書庫的導覽整頁重新載入。
- e2e 放一本會試著執行 script 的 EPUB，確認 script 沒有跑。
- PDF：不給 `PDFViewer` scripting manager，PDF 的 JavaScript 不會執行。
- 伺服器只檢查開頭位元組，不解析書，惡意檔案不會在伺服器端被執行或解析。

## 隱私檢查（加進 `npm run e2e -w web -- privacy`）

- 訪客打所有 `/api/books*`、`/api/passages*` 都是同一個 401 body。
- 訪客 `lookup` 書與摘錄的 id，回應和不存在的 id 完全相同（`private`）。
- 公開 space 的卡片提及書或摘錄時，訪客拿到的提及標籤是空的。
- 訪客搜尋書名，`books` 是空陣列。
- 訪客拿書的封面圖（`/api/files/<id>/thumb`）是 404，和不存在的檔案一樣。

## 效能目標（加進 `npm run e2e -w web -- perf`）

| 項目 | 目標 |
|---|---|
| 書庫頁（50 本書）打開 | ≤ 1 秒 |
| 打開 5MB、500 頁的 PDF 到第一頁畫好 | ≤ 1.5 秒 |
| PDF 捲動 | ≥ 50 fps |
| 打開 EPUB 到第一頁畫好 | ≤ 1.5 秒 |
| EPUB 翻一頁 | ≤ 100 ms |
| 首頁、畫布、訪客頁面 | 不會下載 pdf.js、foliate-js（檢查網路請求），既有 perf 項目照樣通過 |

其他：

- 伺服器不解析書；上傳只算一次 sha256，檔案串流回傳。
- 書庫清單不帶檔案，封面用 thumb。
- pdf.js（約 450KB＋worker 1.3MB）與 foliate-js 只在閱讀器載入，worker 與 cMaps 永久快取。
- 書檔永久快取（immutable），第二次打開不下載。

## 風險與先驗證（Task 0 spike）

- pdfjs-dist 6 與 foliate-js 在 Vite 8 的打包、worker、CSP 下能跑；iPhone Safari 能開。
- foliate-js 沒有穩定 API（作者明說），版本固定在 1.0.1，升級要重跑 e2e。
- 中文 PDF 的 cMaps 與文字層選取；直排 EPUB 的翻頁方向。
- Excalidraw 在 CSP 下是否完全正常（e2e 全跑）。

**spike 結果（2026-10-31，Chromium 桌機與手機尺寸，CSP `script-src 'self' 'wasm-unsafe-eval'`）：**

- pdfjs-dist 6.4.299（`PDFViewer`＋`PDFFindController`＋`PDFLinkService`）在 Vite 8 打包、CSP 下正常；`pdf_viewer.mjs` 從 `globalThis.pdfjsLib` 拿 pdf.js，要先設好再 import。
- 不內嵌字型的中文 PDF（`UniCNS-UCS2-H`）：有 cMaps 時文字層是正確的中文，書名、作者、目錄（outline）都讀得到。
- 5.2MB、500 頁（每頁一張圖）的 PDF：從開始載入到第一頁畫好約 0.4 秒（本機）。
- foliate-js 1.0.1：橫排、直排（`writing-mode: vertical-rl`，`book.dir` 為 `rtl`）都正常；書名、作者、目錄、封面（`book.getCover()`）都拿得到；`relocate` 給 `fraction`、`cfi`、章節名稱。
- **CSP 擋得住 EPUB 的 script**：inline script 與 `onerror=` 被擋（主控台有 CSP 違規），`<script src>` 也沒執行；對照組（同一本書、沒有 CSP）`onerror=` 的 script 會執行。所以 e2e 用這本書檢查是有意義的。
- 正式伺服器回傳 `.mjs`（pdf.js worker）與 `.wasm` 的 Content-Type 已由 `server/test/http-static.test.ts` 確認；iPhone Safari 要等部署後由使用者實機確認。
- 雲端開發環境只有文泉驛字型，沒有直排用的字寬，直排的書在截圖裡字會疊在一起（不用 foliate-js 的一般網頁也一樣），不是程式的問題。

**量測結果（2026-10-31，雲端開發環境的 Chrome，`npm run e2e -w web -- perf`，三次平均）：** 書庫 50 本 0.26–0.35 秒；4.8MB、500 頁的 PDF 第一頁 0.97–1.02 秒；PDF 捲動 60fps；3.4MB、40 章的 EPUB 第一頁 0.73 秒；EPUB 翻頁（包括跨章）中位數 3ms、九成 5ms 內、最慢 16ms。
