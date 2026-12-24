# 部落格搬進 Think Space：設計

狀態：Paul 確認（2026-11-08），Task 1–5 完成

## 目標

部落格 paul-learning.dev（`easylive1989/easylive1989.github.io`，Astro、GitHub Pages、每天 build 一次）的內容從 Notion 改到 Think Space：在 Think Space 寫，部落格 build 時用 API 讀公開的文章與書，自己產生靜態頁。SEO、RSS、網域、樣式都留在部落格。

## 已經決定的事（Paul，2026-11-08 討論串）

- 文章的「公開」就代表放上部落格，不另外分「有連結可看」。
- 不另做部落格專區：閱讀區的「部落格」資料夾，子資料夾就是分類（開發日常、30 天輕鬆學會 Flutter 測試、Flutter 開發設計雜談、碎碎念）。部落格的分類就是文章所在資料夾的名稱。
- 搬：111 篇已發佈文章（Notion Status = Done）、2 篇碎碎念、173 本書與 9 篇讀書筆記。不搬草稿。
- 圖片：文章可以上傳圖片（A）。影片：文章可以上傳影片（A）。
- 舊網址不用保留。
- 文章多兩個欄位：發佈日期、摘要。
- 書架：書庫加「沒有檔案的書」，讀書筆記是書底下的一篇文章。
- 上線節奏照部落格原本的（每天一次，加上 push、手動）。Think Space 不需要 GitHub token。
- 提及：指到公開文章的變成部落格上的連結，其他的只留文字。
- 格式以部落格現在畫得出來的為準（見下方「內容盤點」），部落格沒畫的分欄、DartPad 嵌入、linked database 不搬。

## 內容盤點（掃了 40／111 篇文章、2 篇碎碎念、9 篇讀書筆記）

| 格式 | 用量 | Think Space 現在 |
|---|---|---|
| 標題 h1–h4、段落、換行 | 每篇 | 支援 |
| 清單（最多 3 層，內含程式碼、圖片、引言） | 很常見 | 支援；清單裡的圖片要隨 Task 1 確認 |
| 程式碼（dart 為主；yaml、bash、json、cs、html、mermaid） | 約 34／40 篇 | 支援（fenced code 帶語言） |
| 引言（多段） | 約 5 篇、3 本書 | 支援 |
| 分隔線、表格（1 本書） | 少 | 支援 |
| 粗體、斜體、刪除線、inline code、連結 | 常見 | 支援 |
| 上傳的圖片 png／jpg | 約 200 張以上 | **不支援** → Task 1 |
| GIF 動圖 | 8 張 | **不支援**（現在的圖片處理只留第一格）→ Task 1 |
| 外部圖片（Unsplash、raw.githubusercontent.com） | 約 8 篇 | 支援（照連原站） |
| 上傳的 .mov 影片 | 1 篇 5 個 | **不支援** → Task 2 |
| callout（「💼 PART …」） | 3 本書 | 轉成 h2，不另做 |
| 段落底下的子清單 | 1 篇 | 部落格現在丟掉它；轉成 markdown 後會顯示 |
| 連到 Notion 頁面的連結 | 1 本書 | 目標有搬就換成提及，否則只留文字 |

## 拆成的 task（建議順序）

### Task 1：文章裡的圖片

- 文章編輯器（TipTap）加圖片節點：貼上、拖進來、工具列按鈕上傳；markdown 寫成 `![說明](/api/files/<id>/display)`，說明就是圖片的 caption。
- **先確認一個可能的 bug**：編輯器現在沒有圖片節點，編輯一篇含圖片的文章（例如剪下來的網頁）可能把圖片吃掉。先寫會失敗的測試確認，再修。
- 動圖：`processImage` 現在用 `pages: 1`，GIF 只剩第一格。動圖改存成 animated WebP（仍受 `DISPLAY_MAX_BYTES` 限制，太大就縮小）。
- 訪客：公開文章內文裡用到的圖片，訪客拿得到（`file-store.ts` 的 `isPublic` 多查公開文章，跟公開白板一樣）；文章改成隱藏、刪除後，和不存在的檔案一樣 404。
- 備份：照畫布圖片走 `files` 與 R2 的 `file_backups`。Notion：寫計畫時確認文章頁面怎麼附圖（畫布圖片目前附在元素頁面上）。

### Task 2：文章裡的影片

- 上傳 mp4、mov、webm（只看開頭位元組判斷格式，不解析、不轉檔），存在 `FILES_DIR/videos/`，像書檔一樣串流、支援 `Range`、`nosniff`。單檔上限暫定 50 MB。
- markdown 寫法和閱讀頁的播放器在計畫裡定（`<video>` 要經過 DOMPurify，網站的 CSP 不擋 media）。
- 訪客規則和圖片一樣。
- 影片不同步到 Notion，只備份到 R2（Paul 2026-11-08：Notion 的備份之後會拿掉）。

### Task 3：文章的發佈日期與摘要

- `articles` 加 `published_at`（日期，`YYYY-MM-DD`）、`summary`（純文字）。和 `isPublic` 一樣不用 `base`、不 bump `version`、不改 `updatedAt`，同步到 Notion「Think Articles」（`SCHEMA_VERSION` +1）。
- `PATCH /api/articles/<id>`、`think article update --published <日期> --summary <文字>`；文章工具列 ⋯ 裡一個對話框。
- 公開文章第一次變公開時，沒有發佈日期就填今天。

### Task 4：沒有檔案的書

- 實作時改成另一張表 `listed_books`（不放進 `books`：書的上傳、Notion 附檔、R2、閱讀器都假設有檔案），欄位：`category`（類型）、`finished_month`（讀完的月份）、`isbn`、`note`（備註）、`percent`（手動的閱讀進度 0–100）、`notes_article_id`（讀書筆記的文章）、`is_public`。
- 書庫可以「新增書（沒有檔案）」；打開是一頁書的資訊與讀書筆記的連結，不是閱讀器。
- 封面：Think Space 先顯示預設封面；部落格照舊用 ISBN 自己查。
- 不同步到 Notion（Notion 的備份之後會拿掉），跟著資料庫備份到 R2。

### Task 5：給部落格的訪客 API

- `GET /api/public/articles`：所有公開文章的 `[{ id, updatedAt }]`，不帶別的。部落格再用 `GET /api/articles/<id>` 讀每一篇。
- 訪客讀公開文章時多帶 `category`（所在資料夾的名稱）、`publishedAt`、`summary`；仍然不帶 `folderId`、`playedTo`。
- `GET /api/public/books`：公開的書（書名、作者、類型、進度、讀完月份、ISBN、備註、讀書筆記的文章 id；讀書筆記要另外公開才讀得到）。
- 隱私規則（CLAUDE.md）補上：這兩隻是訪客唯一能列出東西的 API，只列公開的；隱藏、刪除的和不存在的一樣不出現。

### Task 6：搬家 script（在部落格 repo，Paul 的電腦上跑一次）

- `scripts/migrate-to-think.mjs`：用部落格的 `NOTION_API_KEY` 讀三個資料庫，Notion block 轉 markdown，上傳圖片與影片，建資料夾與文章（公開、發佈日期是原本的 Created time、摘要是原本的 Summary），建書並連上讀書筆記。
- 可以重跑：Notion id → Think Space id 的對應存在本機的 json 檔，跑過的不重建。最後印出報告（幾篇、幾張圖、哪些 block 被略過）。

### Task 7：部落格改讀 Think Space

- `src/lib/data.ts` 改打 Think Space 的 API（`THINK_BASE_URL`，不用 token），markdown 用 marked 畫、程式碼照舊用 shiki；提及與 `{{red|文字}}` 照上面的規則轉；圖片與影片 build 時下載到 `public/assets/think/`（沿用現在的 cache）。
- 網址改成 `/<分類 md5>/<Think Space 文章 id>/`；RSS、sitemap、og 照舊。
- 每次 build 都重讀每一篇公開文章：`updatedAt` 只代表內文與標題，改公開、發佈日期、摘要時不會變，不能拿它判斷要不要重抓。
- 抓不到 Think Space 或文章數低於 `minArticles` 就讓 build 失敗，網站維持上一版。
- Notion 的程式先留著，確認新版沒問題後再刪。

## 新增的 e2e 測試（動手前請 Paul 確認）

**Task 1（新情境 `article-images`，隱私的部分加在 `privacy`）**
1. 擁有者在文章裡貼上一張圖片：重新整理後還在，閱讀檢視看得到。
2. 編輯含圖片的文章的其他文字並存檔後，圖片還在。
3. 上傳 GIF 動圖後，存下來的是會動的圖（多於一格）。
4. 訪客打開公開文章看得到裡面的圖片。
5. 文章改成隱藏後，訪客拿那張圖和拿不存在的檔案一樣是 404。

**Task 2（新情境 `article-video`，隱私加在 `privacy`）**
1. 擁有者上傳 mp4：閱讀檢視出現播放器，可以播。
2. 影片網址支援 `Range`（回 206）。
3. 訪客看得到公開文章的影片；文章隱藏後和不存在一樣 404。

**Task 3（加在 `reader`、`article-public`）**
1. 擁有者設定發佈日期與摘要，重新整理後還在，文章的 `version` 不變。
2. 文章第一次公開、沒有發佈日期時，自動填今天。

**Task 4（加在 `books`）**
1. 新增一本沒有檔案的書（書名、類型、進度、讀完月份、ISBN、備註），出現在書庫。
2. 打開它是書的資訊頁，可以連到讀書筆記那篇文章。
3. 改進度後重新整理還在。

**Task 5（加在 `privacy`）**
1. `GET /api/public/articles` 只列公開文章的 id 與 `updatedAt`，沒有隱藏、刪除的。
2. 文章改成隱藏後，馬上從清單消失。
3. 訪客讀公開文章時有 `category`、`publishedAt`、`summary`，沒有 `folderId`。
4. `GET /api/public/books` 只列公開的書；隱藏的書和它的讀書筆記，訪客都拿不到。

Task 6、7 在部落格 repo，用單元測試（Notion block 轉 markdown、markdown 畫成 HTML、提及轉連結），不加 Think Space 的 e2e。
