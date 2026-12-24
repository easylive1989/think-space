# 閱讀思考工作區：文章、目錄、RSS 設計

日期：2026-10-29　狀態：PR A、B 已上線；PR C 實作中（見下方「PR C：RSS 訂閱與收件匣」）；D 待做

## 目標

把 Think Space 從「一個主題一個白板」擴大成**閱讀思考工作區**：讀到的東西（網頁文章、RSS）和自己寫的筆記存在一棵像 Obsidian 的目錄樹裡，用 Obsidian 式的閱讀器看，並和 space 互相提及、反向連結。

不做：Obsidian 的 Graph、Base、Canvas（space 已經取代 Canvas）、「未連結的提及」、本機 markdown 檔。

## 與使用者確認過的決定

| 題目 | 決定 |
|---|---|
| 像 Obsidian 的哪部分 | 階層式目錄、盡量一致的閱讀檢視、反向連結與引用（可連到 space 或其他文章） |
| 文章放哪 | 獨立的「閱讀」區，文章不屬於任何 space；space 不放進目錄樹，維持首頁書架與 group |
| 筆記 | 筆記就是沒有來源網址的文章，和網頁文章同一棵樹、同一種資料 |
| 編輯 | 預設閱讀檢視，按「編輯」切到 markdown 編輯（沿用文字卡的 TipTap：表格、變色、提及），存檔帶版本檢查 |
| 目錄 | 資料夾無限巢狀、可拖曳移動、改名；不在資料夾的文章歸「未分類」；資料夾要清空才能刪 |
| 連結 | 沿用 `[[id|顯示文字]]`，打 `[[` 跳出選單搜尋文章或 space；space 的卡片也能提及文章 |
| 閱讀器版面 | 左：目錄樹；中：文章；右：反向連結、出去的連結、大綱三個分頁。手機上左右收成抽屜 |
| 存網頁 | 貼網址 → 伺服器抓網頁、Readability 擷取正文、轉 markdown 存下；圖片保留外部連結 |
| RSS | 伺服器每 30 分鐘抓一次；新項目進收件匣（未讀），「儲存」才擷取全文進文章庫，「略過」丟掉；收件匣項目 30 天後自動清掉；可貼首頁網址自動找 feed、可匯入 OPML；訂閱列表是平的；收件匣可依訂閱篩選 |
| 畫線送到 space | 選一段文字 →「送到 space」→ 選 space → 在該 space 現有內容右邊新增便利貼：引文＋`[[文章]]` 提及；文章裡不留標記 |
| 刪除 | 文章刪除前確認，直接刪（軟刪除，同 space，不做垃圾桶） |
| 誰看得到 | 只有擁有者。訪客打 `/api/folders*`、`/api/articles*`、`/api/feeds*`、`/api/inbox*` 一律同一個 401 |
| Notion | 要同步：資料夾、文章、RSS 訂閱各一個資料庫；收件匣裡還沒存的項目只在 SQLite |
| 搜尋 | 文章標題與內文進全域搜尋，結果標「文章」並附資料夾路徑（只有擁有者） |
| 入口 | 標題列「閱讀」（擁有者才有）；`/read`（未分類／收件匣）、`/read/<文章 id>` |
| think CLI | 要做（使用者改變主意），每個 PR 加上自己那部分的指令，並更新 `skills/` |

## 拆成四個 PR（各自上線，每次合併前都問）

- **A：目錄樹＋筆記＋閱讀器＋反向連結＋搜尋＋Notion 同步＋CLI**（這份文件寫得最細）
- **B：貼網址存文章**（`think article save`）
- **C：RSS 訂閱與收件匣**（`think feed`、`think inbox`）
- **D：畫線送到 space**

## 資料模型（PR A）

```ts
// shared/src/model.ts
interface FolderRecord { id; name; parentId?: string; createdAt; updatedAt }
interface ArticleRecord {
  id; title; folderId?: string;      // 沒有 folderId = 未分類
  body: string;                      // markdown，提及與變色同卡片
  sourceUrl?: string;                // 筆記沒有；PR B 開始填
  version: number;                   // 每次寫入 +1，寫入要帶 base
  createdAt; updatedAt;
}
```

SQLite（migration v13）：

```sql
CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE articles (id TEXT PRIMARY KEY, title TEXT NOT NULL, folder_id TEXT, body TEXT NOT NULL,
  source_url TEXT, version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX articles_by_folder ON articles(folder_id) WHERE deleted = 0;
```

id 都是 UUID（和 space 一樣），所以提及的 id 不會和元素、space 撞。

## 領域層

- `domain/folder.ts`：`newFolder`、`renameFolder`、`moveFolder(folder, parentId, ancestorsOf)`——不能移到自己或自己的子孫底下（`DomainError("folder_cycle")`）；`canDeleteFolder`（沒有活的子資料夾與文章）。
- `domain/article.ts`：`newArticle`、`editArticle(current, patch, base, now)`——`base !== current.version` 回傳衝突（不丟例外，跟畫布一樣回報 `{ conflict: { version } }`）；標題空白時用 `articleTitle(body)`（第一行）或「未命名」。
- `domain/viewer.ts` 加 `canSeeArticle = (viewer) => viewer === "owner"`。
- `domain/repositories.ts` 加 `FolderRepository`、`ArticleRepository`；存檔時排進 outbox（`folder`、`article`），文章存檔時同時更新提及連結（`element_links`，from_id 為文章 id）與搜尋索引（`search_docs`，element_id 欄位放文章 id）。
- `application/reading-service.ts`：`tree()`、`createFolder`、`renameFolder`、`moveFolder`、`deleteFolder`、`listArticles(folderId?)`、`getArticle`、`createArticle`、`updateArticle(id, patch, base)`、`deleteArticle`。只給擁有者（HTTP 層 `requireOwner`）。

## 提及與反向連結

- `TargetKind` 加 `"article"`。`ElementSummary` 的 ok 型別加一種：`{ status: "ok"; kind: "article"; id; label; folderPath: string }`（沒有 spaceId），前端用 kind 分辨要開 `/read/<id>` 還是 space。
- `relations.ts` 的 `target(id)`：元素 → space → 文章。訪客看文章一律 `unseenSummary`（`private`），和隱藏 space 的元素一樣，所以訪客分不出「文章」和「隱藏內容」。標籤遮蔽沿用 `redactMentions`。
- `mentionedBy` 查詢原本 join `elements`，改成「元素或文章」兩邊都算（文章提到的 space 或卡片，在 space 的「被提到」與卡片的關聯面板也會出現；訪客看到的是「私人內容」，同現在隱藏 space 的卡片）。
- `searchTargets`（`[[` 選單）加文章：標題符合的文章排在 space 之後、卡片之前。
- 新 API `GET /api/articles/:id/relations`：`{ article, mentions, mentionedBy }`，給閱讀器右欄。

## 搜尋

- `SearchResult` 加 `articles: ArticleHit[]`（`{ article: ArticleSummary; snippet }`），訪客永遠是空陣列（SQL 根本不查）。
- 索引內容是「標題＋內文」，正規化同卡片。
- 搜尋結果與搜尋框：「文章」一區放在 space 與卡片之間，附資料夾路徑。

## HTTP（全部 `requireOwner`，訪客同一個 401）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/folders` | 全部資料夾（平的，前端組樹） |
| POST | `/api/folders` | `{ name, parentId? }` |
| PATCH | `/api/folders/:id` | `{ name?, parentId? \| null }`；循環 → 400 `folder_cycle` |
| DELETE | `/api/folders/:id` | 不是空的 → 409 `folder_not_empty` |
| GET | `/api/articles?folder=<id\|none>` | 清單（不含內文），`updatedAt DESC` |
| GET | `/api/articles/:id` | 含內文與 version |
| POST | `/api/articles` | `{ title?, body?, folderId?, sourceUrl? }` → 201 |
| PATCH | `/api/articles/:id` | `{ base, title?, body?, folderId? \| null }`；版本不對 → 409 `{ error: "conflict", version }` |
| DELETE | `/api/articles/:id` | 204 |
| GET | `/api/articles/:id/relations` | 右欄的反向／出去的連結 |

重建（rebuild）時這些路徑跟 space 一樣唯讀。

## Notion

- 新資料庫「Think Folders」（Name、Folder ID、Parent ID、Created、Updated）與「Think Articles」（Name、Article ID、Folder ID、Source URL、Version、Created、Updated、Storage、Body、Body Length、Content）。
- **與先前說法不同：** 內文不轉成 Notion 頁面的區塊，而是跟卡片文字一樣存在 rich text 屬性（太大就存成附加的 JSON 檔）。原因：markdown ↔ Notion 區塊轉換會掉格式（表格、變色、提及），重建回來會和原本不一樣，違反「不掉資料」。Notion 裡仍看得到全文（Body 屬性）。
- `SCHEMA_VERSION` 升到 6，舊的 Notion 會自動建立這兩個資料庫。
- 全部重建的順序：groups → folders → spaces → articles → elements。父資料夾已刪除或不存在的資料夾放到最上層；資料夾不存在的文章歸未分類。

## 前端

- `App.tsx` 加 `/read`、`/read/:articleId`，`ReaderPage` lazy 載入（不拖慢首頁與畫布）。
- `SiteHeader`：擁有者多一個「閱讀」連結。
- 版面（桌機三欄、手機抽屜）：
  - **左：`FolderTree`**——「未分類」在最上面，資料夾可展開收合（記在 localStorage），每列的「⋯」選單：新筆記、新資料夾、改名、刪除；文章與資料夾可拖曳到資料夾（或拖到「未分類」／最上層）。
  - **中：`ArticleView`**——標題、來源網址（有的話）、更新時間；內文用 `renderMarkdown` 加上提及的即時名稱（`summaryView`）顯示靜態 HTML；「編輯」切到 `MarkdownEditor`，離開或 Ctrl+S 存檔；衝突時顯示「已在其他地方更新」並提供重新載入。
  - **右：`ArticleSidePanel`**——分頁：反向連結、出去的連結、大綱（從 markdown 的標題產生，點了捲過去）。
- 提及標籤的樣式：文章提及加 `mention-article` class；點了開 `/read/<id>`。
- 版式盡量像 Obsidian 的閱讀檢視：內文最寬約 700px、置中、行高 1.6，標題層級清楚。

## think CLI（PR A）

| 指令 | 作用 |
|---|---|
| `think folders` | 目錄樹 |
| `think folder create <名稱> [--parent <資料夾>]` | 建立 |
| `think folder rename <資料夾> <新名稱>` | 改名 |
| `think folder move <資料夾> <父資料夾>\|--root` | 移動 |
| `think folder delete <資料夾>` | 刪除（要先清空） |
| `think articles [--folder <資料夾>\|--unfiled]` | 列出文章 |
| `think article read <id>` | 輸出標題與 markdown 內文 |
| `think article create <標題> [--folder …] [--file\|--text\|--stdin]` | 建立筆記 |
| `think article update <id> [--title] [--file\|--text\|--stdin] [--folder …\|--unfiled]` | 修改（帶讀到的版本；衝突就不寫並說明） |
| `think article delete <id>` | 刪除 |

`<資料夾>` 可以是 id 或路徑（`讀書/心理學`）。`think search` 也列出文章。

## 隱私檢查（加進 `npm run e2e -w web -- privacy`）

- 訪客打所有新路徑都是同一個 401 body。
- 訪客 `lookup` 文章 id 的回應和不存在的 id 完全相同（`private`）。
- 公開 space 的卡片提及文章時，訪客拿到的提及標籤是空的。
- 訪客搜尋文章內的字，`articles` 是空陣列，`elements` 不會因此多出任何東西。

## 效能

- 閱讀器整頁 lazy 載入，首頁、畫布的 bundle 不變。
- 文章清單不帶內文；內文只在打開那篇時抓。
- 非編輯中只顯示靜態 HTML（同文字卡）。
- `perf` e2e 的四項不能退步。

## PR B–D 摘要（之後再細化）

- **B：** `POST /api/articles/import { url, folderId? }`：檢查網址（只准 http(s)、解析後不准私有／本機 IP、跟隨轉址時每一跳都檢查、10 秒逾時、最多 5MB）→ `@mozilla/readability` + `linkedom` 擷取 → `turndown` 轉 markdown → 建立文章（`sourceUrl`、`siteName`、`byline`）。同一網址已存過就直接打開舊的。
- **C：** `feeds`（同步 Notion「Think Feeds」）與 `feed_items`（只在 SQLite）。背景排程每 30 分鐘抓（ETag／Last-Modified），解析 RSS 2.0／Atom；`/read/inbox`；「儲存」= 用 B 的匯入；OPML 匯入；項目 30 天後清掉。
- **D：** 閱讀檢視選取文字出現「送到 space」，選 space 後用 `shared/src/elements.ts` 的 `buildQuoteCard` 建一張便利貼，放在該 space 現有元素的右邊（間隔 80、和最上面的元素對齊、index 在最後），內容是引文、空行、`— [[文章 id|標題]]`。便利貼是純文字，所以不用 markdown 的 `>`；引文裡的 `[[`、`{{` 用零寬空白跳脫，標題裡的 `]` 換成全形，引文最多 2000 字。寬 280，高度依字數估（200～640）。寫入是一般的元素儲存（新元素 `base` 0），伺服器不用改；預設選上次送過的 space（記在 localStorage）。

## PR B：貼網址存文章（細化）

### 流程
1. 擁有者在目錄列按「＋ 網址」（或 `think article save <url>`），送 `POST /api/articles/import { url, folderId? }`。
2. 先比對：同一個網址（去掉 `#…`）已經有沒刪除的文章 → 直接回那篇（`200`，`existing: true`），不再抓。
3. 安全抓網頁（`infrastructure/web/safe-fetch.ts`）：
   - 只准 `http:`、`https:`，不准帳密（`user:pass@`），不限 port（位址檢查照樣做）。
   - **連線時**檢查實際要連的 IP（`lookup` 掛在 `http.request` 上，所以 DNS rebinding 也擋得到）：拒絕 loopback、私有網段、link-local（含 169.254.169.254）、CGNAT、multicast、保留位址、IPv6 的 `::1`、`fc00::/7`、`fe80::/10`、IPv4-mapped 位址。
   - 轉址自己跟（最多 5 跳），每一跳重新檢查網址與 IP。
   - 整體 10 秒逾時；回應（解壓後）超過 2MB 就停；只收 `text/html`、`application/xhtml+xml`。
   - 支援 gzip／deflate／br；字元集看 `Content-Type`，沒有就看 `<meta charset>`，預設 UTF-8（Big5 這類網站也能讀）。
4. 擷取（`infrastructure/web/extract.ts`）：`linkedom` 解析 → `@mozilla/readability` 取正文 → `turndown`（加 GFM 表格）轉 markdown。
   - 相對網址的連結與圖片換成絕對網址；圖片保留外部連結，不下載。
   - `[[` 與 `{{` 會被跳脫（程式碼裡的用零寬空白隔開），網頁內容不會意外變成提及或變色。
   - 擷取在 worker thread 跑：大網頁的解析與轉換可能要好幾秒 CPU，放在主執行緒會卡住所有請求。超過 15 秒就停掉 worker，回 `too_large`。解析前先拿掉 `<script>`、`<style>`、`<svg>`。
   - 正文開頭加一行出處：`*作者 · 網站名*`（有才加）。
   - 標題用 Readability 的標題，沒有就用網址。
   - 轉完超過文章上限（4MB）就拒絕。
5. 建立文章：`sourceUrl` 是最後的網址（轉址後），放進指定資料夾或未分類。同樣排進 outbox 同步到 Notion，不需要新的欄位或 migration。

### 分層
- `application/reading-service.ts` 加 `importArticle(url, folderId?)`（async）：先查重複、再呼叫 `PageReader` 介面（定義在 application，實作在 infrastructure），最後在 transaction 裡建立文章。資料夾不存在要在抓網頁**之前**就拒絕。
- 錯誤用 `ImportError`（`invalid_url`、`blocked_address`、`fetch_failed`、`timeout`、`too_large`、`not_html`、`no_content`），HTTP 轉成 400／400／502／504／413／415／422，body 是 `{ error: code }`。
- 訪客打 `/api/articles/import` 一樣是那個 401。
- 測試與 e2e 需要抓本機網頁：設定 `IMPORT_ALLOW_PRIVATE=true` 才放行私有位址，正式環境不設。

### 畫面
- 目錄工具列多一個「＋ 網址」，打開一個小對話框：網址、存到哪個資料夾（預設目前文章所在的資料夾）。抓取中顯示「擷取中…」，失敗顯示對應的中文訊息；已經存過就打開舊的並提示「這個網址已經存過」。

### think CLI
- `think article save <url> [--folder <路徑或 id>]`：印出文章 id、標題，存過的會註明。

## PR C：RSS 訂閱與收件匣（細化）

### 資料
- `feeds`（migration v14，同步到 Notion「Think Feeds」）：`id`、`url`（feed 本身的網址）、`title`、`site_url`、`created_at`、`updated_at`、`deleted`。另外有只在 SQLite 的抓取狀態：`etag`、`last_modified`、`fetched_at`、`last_error`（改它們不動 `updated_at`、不排 outbox）。
- `feed_items`（只在 SQLite）：`id`、`feed_id`、`guid`（同一個 feed 內唯一；沒有 guid 就用連結）、`url`、`title`、`summary`（純文字，最多 300 字）、`published_at`、`fetched_at`（第一次看到）、`seen_at`（最後一次還在 feed 裡）、`state`（`new`、`saved`、`skipped`）、`article_id`。
- 收件匣只顯示 `state = new` 而且 `fetched_at` 在 30 天內的項目；第一次訂閱時，發布超過 30 天的項目不放進收件匣。已經不在 feed 裡超過 30 天（`seen_at` 太舊）的項目整列刪掉；還在 feed 裡的留著，才不會又冒出來。
- 全部從 Notion 重建時，訂閱回來，收件匣在下次抓取時重新長出來（已略過的會再出現一次，見 backlog）。重建順序 groups → folders → feeds → spaces → articles → elements。

### 抓取
- 沿用 PR B 的安全抓取（同樣擋私有 IP、轉址、10 秒、2MB），只是收 RSS／Atom／XML，並帶 `If-None-Match`、`If-Modified-Since`；304 就只記下抓過了。
- 解析 RSS 2.0、RSS 1.0（RDF）、Atom，在 worker thread 跑（同擷取）。
- 訂閱時給的網址是網頁（HTML）的話，找 `<link rel="alternate" type="application/rss+xml|atom+xml">`；找不到回 `no_feed`。同一個 feed 網址只訂一次。
- 背景每 30 分鐘把所有訂閱抓一輪（一個接一個）；每個 feed 失敗只記在 `last_error`，不影響別的。訂閱當下立刻抓一次。也可以手動「立即更新」。

### 動作
- 「儲存」：用 PR B 的 `importArticle(item.url, folderId)` 存成文章，項目改成 `saved` 並記下 `article_id`（網址存過也算儲存成功）。
- 「略過」：項目改成 `skipped`。
- OPML 匯入：讀 `<outline xmlUrl>`（巢狀的也讀，訂閱列表是平的），一個一個訂閱，回報每個的結果。

### HTTP（全部 `requireOwner`，訪客同一個 401；rebuild 中唯讀）
- `GET /api/feeds`（含每個訂閱的未讀數、最後錯誤）、`POST /api/feeds { url }`（201；已訂閱 200 `existing: true`）、`PATCH /api/feeds/:id { title }`、`DELETE /api/feeds/:id`（連同它的項目）、`POST /api/feeds/:id/refresh`、`POST /api/feeds/refresh`、`POST /api/feeds/opml { opml }`。
- `GET /api/inbox?feed=<id>`、`POST /api/inbox/:id/save { folderId? }`、`POST /api/inbox/:id/skip`。

### 畫面
- 目錄樹最上面多一列「收件匣（未讀數）」，打開 `/read/inbox`：上面是訂閱篩選與「管理訂閱」，下面是項目清單（標題、訂閱名稱、日期、摘要），每項有「儲存」「略過」「原文」。
- 「管理訂閱」對話框：新增網址、匯入 OPML 檔、每個訂閱可以改名、立即更新、取消訂閱，並顯示最後一次的錯誤。

### think CLI
- `think feeds`、`think feed add <網址>`、`think feed rename <訂閱> <名稱>`、`think feed remove <訂閱>`、`think feed refresh [<訂閱>]`、`think feed import <檔案.opml>`。
- `think inbox [--feed <訂閱>]`、`think inbox save <項目> [--folder <資料夾>]`、`think inbox skip <項目>`。
