# 收件匣裡的文章，「閱讀」改名「文件」

2026-11-24，Paul 的要求。討論與比較過的方案見專案資料夾的 `inbox-documents/收件匣與文件-設計討論.md`；畫面見 Claude Design 的「收件匣與文件 demo」。

## 1. 要做的事

1. 收件匣是**唯一的待處理區**：RSS 的條目、Chrome 擴充功能剪的、CLI 與 connector 存的網址、CLI 與 connector 送來的內容（例如每天的新聞）都先進收件匣。
2. 收件匣的條目可以「翻譯」（抓全文並翻成中文，譯文取代原文）或「閱讀」（還沒抓就先抓原文，再打開）。抓下來、翻好的文章**留在收件匣**。
3. 使用者決定要留，才「放到文件」。沒放到文件的，抓下來或翻譯過的也一樣，**30 天後真的刪掉**。
4. 收件匣裡的文章**只能讀**：沒有編輯、公開、⋯ 選單、提到／被提到／畫線／大綱的側欄、白板面板、畫線、送到白板、文章 AI。只有翻譯、Podcast 的產生逐字稿、播放。放到文件後才有全部的功能。
5. 「閱讀」改名「文件」：放自己寫的東西與決定留下來的文章。

## 2. Paul 的決定

| 問題 | 決定 |
| --- | --- |
| 資料放哪 | `articles` 同一張表，多 `inbox_since`（方案 A′） |
| 剪輯、`save_url`、`think article save` | 進收件匣的「存網址」那一列（帶資料夾的例外，見 4.4） |
| CLI、connector 送內容 | `think inbox add`、`add_to_inbox`，格式（markdown、HTML、一天一篇或一則一篇）由使用者決定 |
| 30 天 | 從抓下來（或送進來）那一刻算，翻譯完成時重算 |
| 到期 | 真的刪除（`DELETE`）；R2 的快照 7 天後救不回來，Paul 同意 |
| 略過有全文或譯文的 | 不跳確認，提示裡幾秒內可「復原」，之後真的刪 |
| 收件匣裡畫線、送到白板 | 不行 |
| Podcast 產生逐字稿 | 收件匣裡就能用 |
| 卡片的按鈕 | 「翻譯／閱讀／放到文件／略過」（「讀全文」與「打開」合成「閱讀」） |
| 點標題 | 等於「閱讀」，在收件匣裡打開；↗ 才開原站 |
| 放到文件的方式 | 按鈕下的選單（demo 的 A），上次用的資料夾排第一，最後是「未分類」 |
| 側欄的來源 | 各訂閱、一列「存網址」、`--source` 送來的各自一列（例如「每日新聞」） |
| 手機的收件匣閱讀頁 | 底部動作列（翻譯、放到文件、略過）取代分頁列 |

| 「文件」的 badge | 拿掉（未分類不再是待辦） |
| 文件裡的翻譯 | 拿掉：翻譯只在收件匣。文章頁沒有「翻譯」；`POST /api/articles/<id>/translate` 與 `think article translate` 只收收件匣文章（文件裡的回 409 `not_in_inbox`）；CLI 上傳別處翻好的 `PUT …/translation` 照舊 |
| 匯出所有資料 | 收件匣文章不放進匯出的 zip |

照設計討論的建議：導覽的 icon 換成文件。

## 3. 資料

### 3.1 schema v45（只往後加）

```sql
ALTER TABLE articles ADD COLUMN inbox_since INTEGER;    -- NULL：在文件；有值：進收件匣（或翻好）的時間 ms
ALTER TABLE articles ADD COLUMN inbox_source TEXT;      -- 收件匣的來源列：NULL 是「存網址」，否則是 --source 的名稱（最多 60 字）
ALTER TABLE articles ADD COLUMN inbox_key TEXT;         -- think inbox add 的 --key：同一個 key 再送就換掉那篇
ALTER TABLE articles ADD COLUMN translated_at INTEGER;  -- 最後一次被譯文取代的時間；NULL：沒翻過（以前翻過的不回填）
ALTER TABLE articles ADD COLUMN inbox_skipped_at INTEGER; -- 收件匣文章被略過的時間：清單不列，下一輪到期工作刪掉；復原清回 NULL
CREATE INDEX articles_in_inbox ON articles(inbox_since) WHERE inbox_since IS NOT NULL AND deleted = 0;
CREATE UNIQUE INDEX articles_inbox_key ON articles(inbox_key) WHERE inbox_key IS NOT NULL AND deleted = 0;
```

- 從 RSS 抓下來的文章用 `feed_items.article_id` 連回條目（不用改 `feed_items` 的 schema）；條目抓了全文 `state` 仍是 `new`，放到文件時才變 `saved`。
- `ArticleRecord` 多 `inboxSince?`、`inboxSource?`、`translatedAt?`（`shared/src/model.ts`）。

### 3.2 規則（`server/src/domain/article.ts`）

- `holdArticle`：新文章進收件匣。`keepArticle(article, folderId | null)`：清掉 `inbox_since`、`inbox_source`、`inbox_key`，設資料夾。
- **不變量：收件匣文章沒有資料夾、不是公開。** 筆記（自己寫的、沒有 `source_url`）與帶資料夾建立的東西永遠在文件。`think inbox add` 送來的可以沒有 `source_url`、可以是 HTML。
- 翻譯完成（`TranslationService` 寫入譯文時）：設 `translated_at`；收件匣文章同時把 `inbox_since` 設成現在，條目的 `fetched_at` 也設成現在。

### 3.3 誰看得到（結構上擋，不靠每個查詢記得）

- `ArticleRepository` 的 `get`、`list`、`findBySourceUrl` 以外的讀取**只回文件裡的文章**。所以一般的文章 API（`GET`／`PATCH`／`DELETE /api/articles/<id>`、公開、來源網址、音檔網址、發佈日期、文章 AI、書籤、畫線、送到白板、文章卡）對收件匣文章就是 404，和不存在一樣。
- `InboxArticleRepository`（同一張表、`inbox_since IS NOT NULL` 的那一半）只給收件匣的 use case；能做的事是白名單：讀、翻譯、產生逐字稿、記播到哪、放到文件、丟掉。
- 兩邊都要看的，各自明講：`findBySourceUrl`（同網址只存一次）、`TranslationService`、`TranscriptionService`、`article_played`。
- 不寫 `search_docs`、`element_links`、`recent_views`；放到文件時才寫搜尋索引與提及。直接查 `articles` 的 SQL（`relations.ts` 的 `oneArticle` 與標題比對、`recent.ts`、匯出、卡片牆、`NotesPicker` 用的清單）加條件。有一個單元測試逐一打這些 API，確認都沒有收件匣文章。
- `lookup` 對收件匣文章回 `private`（擁有者與訪客都一樣，和不存在相同）；`planArticleCards` 不收它的 id。

### 3.4 30 天到期

- 條件：`inbox_since < now − 30 天`。在 `FeedService.refreshAll` 最後（每 30 分鐘、每個帳號；試用版打開收件匣時）跑，和 `inbox.prune` 同一步。翻譯中、產生逐字稿中的先跳過。
- 真的 `DELETE`，連同 `article_played`，`feed_items.article_id` 設回 `NULL`（條目跟著 `fetched_at` 一起離開待處理）。收件匣文章不能編輯，圖片是原站網址、podcast 不存音檔，所以沒有檔案要清。
- 保護：刪之前再檢查有沒有畫線、提及、文章卡指到它（正常入口都擋了，只防手打 id），有就改成放到「未分類」而不是刪。
- 回滾保護：每次開資料庫（`migrate` 最後）把 `inbox_since IS NOT NULL AND (folder_id IS NOT NULL OR is_public = 1)` 的清成 `NULL`（舊版程式可能把它搬進資料夾或公開了）。
- 隱私權政策補一句：收件匣裡沒放到文件的內容 30 天後刪除。

### 3.5 略過與復原

- 略過只有摘要的條目：照現在。
- 略過有全文的：條目變 `skipped`，文章設 `inbox_skipped_at`（清單不列；翻譯中、產生逐字稿中的先取消）。提示顯示「已略過 · 復原」約 6 秒；「復原」（`POST /api/inbox/<id>/unskip`，CLI 與 connector 也能用）清掉它、條目回到 `new`。到期工作最快 30 分鐘後才真的刪，所以復原來得及。「已略過」分頁的「移回收件匣」也一樣：文章還沒被刪就一起回來，刪了就是只有摘要的條目。再存同一個網址找到略過中的那篇：清掉 `inbox_skipped_at`、`inbox_since` 設成現在。
- 「全部略過」只略過只有摘要的條目。
- 取消訂閱：抓過全文的文章留在收件匣（沒有訂閱的條目），照自己的 30 天。

## 4. 進收件匣的入口

### 4.1 RSS 條目

`FeedService.saveItem`、`clipItem`（YouTube 經擴充功能）、`saveEpisode` 改成建收件匣文章、條目留在 `new` 並填 `article_id`。同一個網址已經在文件裡：不新增，條目變「已放到文件」，提示「之前存過了 · 打開」。

### 4.2 「翻譯」

網頁依序做：沒有全文先抓（4.1）→ `POST /api/articles/<id>/translate`（現有的，帶 `X-Think-Key-*`；`TranslationService` 改用兩邊都看得到的 repository）。

- 這台裝置沒有 key：不抓、不翻，條目上寫「這台裝置還沒設 key」連到 `/settings/ai`。
- 超過 3 萬字：抓完才知道字數，抓完後 `confirm` 預估費用；取消就停在原文。
- 每個帳號同時最多翻 2 篇（`TranslationService` 加排隊），其他寫「等待翻譯」。
- 翻譯中「放到文件」：照樣翻完，譯文寫進文件裡那篇（id 不變）。
- HTML 的收件匣文章沒有「翻譯」。
- 清單上有翻譯在跑時每 2 秒讀一次進度，沒有就不輪詢。

### 4.3 CLI 與 connector 送內容

- `POST /api/inbox/articles`（只有擁有者，訪客同一個 401）：`{ title?, body, format?: "html", sourceUrl?, source?, key? }`。`key` 已經有收件匣文章：換掉那篇的標題與內文、`inbox_since` 設成現在（不新增）；`key` 那篇已經放到文件：新增一篇（不碰文件裡的）。HTML 照 HTML 文章的規則先清過。
- CLI：`think inbox add [<標題>] --file x.md|x.html [--html] [--source <名稱>] [--key <key>]`。
- connector：寫入工具 `add_to_inbox`（同上的欄位；只讀的連線被拒、什麼都不寫）。
- `skills/think-space-news` 改用 `think inbox add --html --source 每日新聞 --key news:<日期>`，不再建「新聞」資料夾。

### 4.4 存網址（擴充功能、`save_url`、`think article save`、`POST /api/articles/import`、`POST /api/articles/clip`）

- 沒帶資料夾：進收件匣的「存網址」列。
- 帶資料夾（`folderId`、`--folder`、`save_url` 的 `folder`）：照舊直接進文件。`skills/think-space-research` 這類存了要留著的流程改成帶資料夾。
- 擴充功能存好後的提示改成「已存到收件匣」。

### 4.5 connector 與 CLI 的其他工具

- `list_inbox`／`think inbox`：條目帶文章的狀態（有沒有全文、有沒有翻譯、還剩幾天），也列出 `add_to_inbox` 送來的。
- `read_article`／`think article read`：收件匣文章讀得到，帶 `inbox: true`。
- `save_inbox_item`：抓全文留在收件匣；帶 `folder` 才放到文件。新的寫入工具 `keep_article`（`{ id, folder? }`）與 `think inbox keep <id> [--folder]`。
- `list_articles`、`move_article`、`edit_article` 照一般文章 API，看不到收件匣文章。

## 5. 畫面

### 5.1 收件匣（`/inbox`）

- 側欄：全部、存網址、`--source` 的各列、各訂閱（照舊分組）。手機是 chip 列。
- 分頁：「待處理／已略過／已放到文件」。待處理上方有篩選 chip「全部／有全文」。
- 卡片：一個藍色主按鈕（沒有全文時「翻譯」，有全文時「閱讀」），其餘「翻譯」「閱讀」「放到文件 ▾」「略過」。按鈕列右邊是狀態（已抓全文 · 英文／翻譯中 N/M／等待翻譯／已翻譯／失敗與原因）與「還剩 N 天」，剩 3 天以內是橘色標籤。翻好的卡片標題換成中文，下面一行小字是原標題。
- 「放到文件 ▾」：選單列出資料夾（上次用的第一個，最後是「未分類」），選了就放；提示「已放到文件「AI 工程」· 打開」。
- 說明文字：「沒放到文件的，30 天後自動移除，翻譯過的也一樣。」
- 收件匣的 badge：待處理的條目數（有全文的也算）。

### 5.2 在收件匣裡讀（`/inbox/read/<文章 id>`）

- 新的精簡元件 `reader/InboxArticle.tsx`（照 `VisitorArticle.tsx`，lazy），重用 `ArticleView`、`ArticleVideo`、`ArticleAudio`、翻譯進度條；**不載入** TipTap、白板面板、Excalidraw。
- 工具列：‹ 收件匣、翻譯（或進度與取消）、放到文件 ▾、略過、↗ 原站；一行「還在收件匣 · 還剩 N 天。放到文件之後才能編輯、畫線、公開、放上白板」。文末再一次「放到文件／略過」。
- 有：YouTube 與跟著走的逐字稿、podcast 的播放、記播到哪、產生逐字稿、程式碼上色、文章字級、HTML 文章的 sandbox iframe。
- 沒有：編輯、公開、⋯、側欄、白板面板、選字的畫線選單、文章 AI、「被 N 個地方提到」。
- 擁有者開 `/read/<收件匣文章 id>` 轉到這裡；放到文件後 `/inbox/read/<id>` 轉到 `/read/<id>`。
- 手機：底部動作列（翻譯、放到文件、略過）取代分頁列。

### 5.3 文件（原本的閱讀，`/read`）

- 只改字：導覽列、頁首、`document.title`、最近觀看的「去閱讀」、設定頁與授權頁的說明、connector 與 CLI 的說明、docs、skills、landing、試用版的範本。網址 `/read`、`/read/<id>`、程式名稱、localStorage key、設定頁的「閱讀」分類（調字級）不改。
- 導覽列「文件」沒有 badge、icon 換成文件。
- 未分類照舊在目錄樹最上面，只放沒選資料夾的筆記與放到文件時選了「未分類」的。**未分類裡的文章和資料夾裡的一模一樣**（Paul 的要求）：沒有 badge、沒有翻譯，也沒有任何只給未分類的特別行為（`ReaderPage.tsx` 的 `canTranslate` 拿掉）。

## 6. 試用版

`trial/src/app.ts` 組的 app 跟著改：收件匣的「閱讀」「放到文件」「略過」能用；沒有「翻譯」（試用版沒有 AI）；沒有 `POST /api/inbox/articles`（404）。CI 的 `npm test -w trial` 要過。

## 7. 現有資料

- 未分類的文章不動，留在文件。正式站現在未分類只有 1 篇。
- `feed_items` 已經是 `saved` 的條目照舊，出現在「已放到文件」。
- `translated_at` 不回填。

## 8. Task

每個都能單獨上線，2–6 照順序。

1. 「閱讀」改名「文件」（只改字、拿掉 badge、換 icon、文章頁拿掉「翻譯」）。
2. 文章的收件匣狀態（伺服器）：schema v45、domain、兩個 repository、一般 API 看不到、放到文件的 API、回滾保護。做完沒有任何文章會進收件匣。
3. RSS 條目的「閱讀」與「放到文件」：條目狀態、按鈕、選單、分頁改名、還剩 N 天、略過與復原。
4. 在收件匣裡讀：`InboxArticle`、轉址、YouTube、podcast、手機底部動作列。
5. 30 天到期：到期工作、保護、隱私權政策。
6. 「翻譯」：一鍵抓＋翻、進度、沒有 key、長文確認、失敗、同時 2 篇、`translated_at`。
7. 其他入口：存網址進收件匣、`POST /api/inbox/articles`、`think inbox add`／`keep`、connector 的 `add_to_inbox`／`keep_article` 與工具說明、新聞與 research skill。
8. 收尾：`CLAUDE.md`、`docs/`、試用版。

## 9. e2e 案例

新情境 `npm run e2e -w web -- inbox-articles`（假的 feed、假的 Claude）。

**閱讀與放到文件**
1. RSS 條目按「閱讀」：抓全文並在收件匣裡打開；回到清單，條目還在待處理，標「已抓全文 · 英文」與「還剩 30 天」；文件的目錄樹沒有它。
2. 點條目標題也是在收件匣裡打開；↗ 開原站（新分頁）。
3. 收件匣的閱讀頁只有 ‹ 收件匣、翻譯、放到文件、略過、↗；沒有編輯、🔒、⋯、側欄、白板面板；選字不跳畫線選單。
4. 收件匣的閱讀頁不下載編輯器與 Excalidraw 的 chunk。
5. 「放到文件 ▾」選資料夾：條目到「已放到文件」；文件的那個資料夾有這篇，id 沒變；打開後編輯、公開、側欄、白板面板都在。
6. 選「未分類」：出現在文件的未分類。下次打開選單，上次用的資料夾排第一。
7. 同一個網址已經在文件裡：按「閱讀」不新增，提示之前存過、能打開。
8. 擁有者開 `/read/<收件匣文章 id>` 轉到收件匣裡的那篇；放到文件後反過來。
9. 重新整理後狀態都還在。

**翻譯**
10. 只有摘要的條目按「翻譯」：抓全文、顯示進度、翻好後標題是中文、下面一行是原標題、標「已翻譯」。
11. 已有全文的按「翻譯」：不重抓，只翻。
12. 這台裝置沒有 key：不抓、不翻，提示連到設定。
13. 超過 3 萬字：抓完跳確認；取消停在原文。
14. 翻譯失敗：顯示原因，仍是原文，「再試一次」能翻好。
15. 翻譯中「放到文件」：翻完後文件裡那篇是中文。
16. 連按 4 篇「翻譯」：同時只跑 2 篇，其他寫「等待翻譯」，最後都翻好。
17. HTML 的收件匣文章沒有「翻譯」。

**當作還不存在**
18. 全域搜尋搜不到收件匣文章；放到文件後搜得到。
19. `[[` 候選、白板的「加到這個白板」沒有它。
20. 打開收件匣文章後，最近觀看沒有它。
21. 匯出的 zip 沒有它；放到文件後有。

**到期、略過**
22. 時間往後 31 天再更新訂閱：沒放到文件的（原文與翻好的）都不見，API 讀它是 404；放到文件的還在。
23. 第 29 天翻好的，第 31 天還在（翻好時重算）。
24. 略過有全文的條目：沒有確認，提示裡按「復原」回到原狀；不按的話到期工作跑過後文章不見，「移回收件匣」回來的是只有摘要的條目。
25. 「全部略過」不動有全文的條目。
26. 取消訂閱：抓過全文的文章還在收件匣。

**其他入口**
27. 擴充功能剪的網頁進收件匣的「存網址」，文件裡沒有。
28. connector 的 `save_url` 與 `think article save` 進「存網址」；帶資料夾的直接進文件。
29. `think inbox add --source 每日新聞 --key news:2026-11-24`：側欄多「每日新聞」一列；同一個 key 再送是換掉不是新增；放到文件後再送同一個 key 是新增一篇。
30. connector 的 `add_to_inbox` 一樣能送（markdown 可以翻譯）；只讀的連線被拒、什麼都沒寫。
31. `list_inbox`／`think inbox` 帶文章狀態與還剩幾天；`list_articles` 不列收件匣文章；`keep_article` 放到文件。

**YouTube、podcast**
32. YouTube 條目沒有擴充功能：「閱讀」「翻譯」是現在那句提示，條目不變。
33. Podcast 條目「閱讀」：收件匣裡能播、記播到哪、能產生逐字稿；放到文件後照樣記得播到哪。

**改名、手機**
34. 導覽列是「文件」，沒有 badge；文件裡的文章（含未分類）沒有「翻譯」；訪客讀 `/read/<公開文章>` 照舊。
35. 手機：收件匣閱讀頁是底部動作列；收件匣的按鈕至少 44px。

**併進現有情境**
- `privacy`：擁有者對收件匣文章打 `PATCH`／`DELETE /api/articles/<id>`、公開、文章 AI、書籤、`POST /api/spaces/<id>/highlights` 都和不存在一樣（什麼都不改）；訪客 `GET /api/articles/<收件匣文章 id>` 和隱藏、不存在同一個 404，`lookup` 同一個 `private`；訪客打 `POST /api/inbox/articles`、放到文件的 API 同一個 401。
- `perf`：收件匣 500 則（其中 50 篇有全文）1 秒內；首頁、畫布不下載收件匣的閱讀元件。
- `trial`：沒有「翻譯」，「閱讀」「放到文件」能用。
- `feeds`、`reader`、`translate`、`clipper`、`connector`、`cli`：跟著新的按鈕、去處與「文件」改。
