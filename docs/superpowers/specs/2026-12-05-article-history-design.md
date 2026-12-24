# 文章的版本歷史：看舊版本、和現在比較、還原

2026-12-05，Paul 的要求（「文章版本會佔用多大空間」→ 選了第 7 項，「你仔細思考一下」）：文件裡的文章留下以前的版本，可以看、和目前的內容比較差異、還原；差異畫面沿用 AI 提議的差異預覽。

## 1. 決定

| 問題 | 決定 |
|---|---|
| 哪些文章有版本 | 文件裡的 markdown 文章。收件匣的文章沒有（30 天就刪，翻譯前的原文本來就不保留）；HTML 文章沒有（每天的新聞，網站上不能編輯） |
| 什麼時候留一版 | 內容（標題或內文）被改掉時，把**改之前**的樣子留成一版（目前的內容就是文章本身，不另存） |
| 合併 | 改之前的內容存在不到 10 分鐘就被改掉的不留（一直在改的中間狀態）；但下面幾種一定留：這篇還沒有任何版本（例如剪下來的原文第一次被改）、離上一個留下的版本超過 1 小時（長時間一直改時每小時至少一版）、這次是 AI 生成套用／復原、翻譯、加上逐字稿、Claude 或 CLI 的修改、還原版本 |
| 只改資料夾、來源網址、音檔、發佈日期與摘要、AI 簡介 | 不算改內容，不留版本 |
| 怎麼存（空間） | 照空行切成段落，**同一篇文章裡一樣的段落只存一份**，每一版只記它由哪些段落組成。改一段只多存那一段 |
| 留多少 | 每篇最多 30 版，而且每篇的歷史（存下來的段落）最多 2 MB；超過就丟最舊的版本（至少留最新的一版）。不依天數刪：去重後舊版本幾乎不佔空間，常常改的文章才會滿 |
| 還原 | 「還原成這一版」= 用那一版的標題與內文改這篇（一般的編輯，帶版本檢查）；改之前的內容照規則先留成一版，所以還原也能再改回來 |
| 文章被永久刪除 | 版本一起刪（垃圾桶的 `purge`、收件匣到期不會有版本）。移到垃圾桶時版本留著，還原文章就都在 |
| 不進的地方 | 搜尋、`[[` 候選、被提到、匯出、問 AI 都只看目前的內容；舊版本裡的提及不算 |
| 誰能用 | 只有擁有者：訪客同一個 401；只讀 token 能看、不能還原（403 `read_only_token`）；試用版沒有（API 404、畫面沒有入口） |
| CLI、connector | 這次不做 |

### 空間估算

一篇 10 KB 的筆記改 30 次、每次改一兩段（約 500 bytes）：全文各存一份是 300 KB，段落去重約 10 KB + 30 × 0.5 KB + 每版的段落清單（50 段 × 約 8 bytes）≈ 37 KB。一個帳號 500 篇文章、平均 3 版大約多幾 MB；每篇上限 2 MB，最壞的情況也有上限。R2 的每日快照留 7 天，資料庫小了快照也跟著小。「同步與備份」多一行「文章的版本歷史約 N MB」。

## 2. 資料（schema v56，只往後加）

```sql
CREATE TABLE article_versions (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,          -- 那一版的內容最後寫入的時間（文章當時的 updated_at）
  kept_at INTEGER NOT NULL,     -- 被改掉、留成一版的時間
  cause TEXT NOT NULL,          -- 'edit' | 'ai' | 'restore' | 'other'：為什麼留下（畫面上的標籤）
  title TEXT NOT NULL,
  parts TEXT NOT NULL,          -- JSON：依序的段落 id
  bytes INTEGER NOT NULL        -- 那一版的 UTF-8 大小（列表上顯示用）
);
CREATE INDEX article_versions_by_article ON article_versions(article_id, kept_at);
CREATE TABLE article_version_parts (
  id INTEGER PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  hash INTEGER NOT NULL,        -- 段落文字的 53-bit 雜湊（純 JS，試用版也能跑）；找到後再比對文字
  text TEXT NOT NULL
);
CREATE INDEX article_version_parts_by_hash ON article_version_parts(article_id, hash);
```

- 段落的切法要能**一字不差地接回去**：在每一串連續的空行之後切開，分隔的換行留在前一段的結尾，`join("")` 就是原文（`shared/src/article-parts.ts`）。和差異畫面的 `articleBlocks` 不同（那個會 trim、不切程式碼區塊），存檔只求能接回去。
- 丟掉版本後，這篇已經沒有任何版本用到的段落一起刪（只看這一篇）。
- 規則是純函式（`domain/article-history.ts`）：`shouldKeep(before, { now, cause, last })`、`toPrune(versions, limits)`。

## 3. 在哪裡留版本

所有改文章內容的路都經過 `ArticleRepository.save`（`updateArticle`：網頁、AI 生成的套用與復原、connector、CLI）或 `AnyArticleRepository.save`（翻譯、加上逐字稿、上傳譯文）。兩個 `save` 多一個參數 `cause`（沒給是 `edit`），寫入前讀出目前的標題與內文，內容不一樣、文章在文件裡、不是 HTML，就照規則交給 `ArticleVersionRepository.keep`，在同一個 transaction 裡。`ReadingService.updateArticle` 的 `ArticlePatch` 多 `cause`：AI 的 `apply`／`undo` 帶 `ai`，`OutsideWrites`、connector 與 token（CLI `--yes`、腳本）的直接寫入帶 `other`（`PATCH` 有 session 才是 `edit`），還原帶 `restore`。

## 4. API（`http/article-history-routes.ts`，只有擁有者）

- `GET /api/articles/<id>/versions` → `{ versions: [{ id, at, keptAt, cause, title, bytes }] }`，新的在前；收件匣的文章、HTML 文章、不存在的 404。
- `GET /api/articles/<id>/versions/<vid>` → `{ id, at, keptAt, cause, title, body }`。
- `POST /api/articles/<id>/versions/<vid>/restore`（`{ base }`）→ `{ article }`；`base` 不是目前的版本 409 `conflict`（帶目前的文章），版本不存在 404。
- `GET /api/settings/backup` 的 `BackupView` 多 `historyBytes`。

## 5. 畫面

- 入口：文章工具列 ⋯ 的「版本歷史…」（編輯中、HTML 文章、收件匣、旁邊的面板沒有）。
- 打開後閱讀區換成歷史畫面（`reader/ArticleHistory.tsx`，lazy；網址 `?history`，上一頁回到文章）：
  - 桌機：右邊一欄版本清單（「目前的版本」在最上面，接著每一版：日期時間、標籤「AI 改之前」「還原之前」、大小），左邊是選到的那一版。
  - 選到的那一版預設是「和目前的版本比較」：沿用 AI 提議的差異畫法（`ai/proposal-review.ts` 的 `reviewOf`，`<del>` 紅、`<ins>` 綠、變動的字標深），方向是**從這一版到現在**（紅色是之後刪掉的，綠色是之後加上的），上方寫「N 處不一樣」與 ↑ ↓ 跳到下一處；可以切成「只看這一版」（照閱讀檢視畫）。一樣就寫「和目前的版本一樣」。
  - 「還原成這一版」：原生 `<dialog>` 確認（「目前的內容會先留成一個版本，還原之後也能再改回來」），還原後回到文章並說「已還原成 12/5 14:03 的版本」。有沒存的草稿時先說「這篇有還沒存到伺服器的修改，還原會讓草稿和伺服器不一樣」。
  - 手機：先是清單，點一版是整頁的那一版，左上 ‹ 回清單；「還原成這一版」在底部。
  - 沒有版本時：「還沒有以前的版本。改了這篇之後，改之前的內容會留在這裡。」
- 「同步與備份」多一行「文章的版本歷史約 N MB」。

## 6. e2e（新的情境 `article-history`）

1. 新筆記寫好後改一次 → 版本歷史列出「目前的版本」與改之前的那一版（這篇的第一個版本一定留）。
2. 10 分鐘內接著再存兩次 → 不多版本（中間狀態不留；10 分鐘與 1 小時的規則由單元測試用假時間測，e2e 的伺服器沒有假時間）。
3. 選一個舊版本 → 差異畫面標出之後刪掉的（紅）與加上的（綠）、標題的變更，「只看這一版」畫出那時候的文章；↑ ↓ 跳到每一處。
4. 還原成舊版本 → 確認後文章是那一版的內容；版本清單多一版「還原之前」，再還原它就回到原本的內容。
5. 還原時別的分頁已經改過 → 寫「這篇在別的地方改過了」，什麼都不寫。
6. AI 生成套用提議 → 版本清單有「AI 改之前」那一版（就算 10 分鐘內剛改過）。
7. 只搬資料夾、改來源網址 → 不多版本。
8. 收件匣的文章、HTML 文章 → ⋯ 沒有「版本歷史…」；放到文件後第一次改，剪下的原文留成一版。
9. 舊版本裡的提及不算「被提到」，搜尋找不到只在舊版本裡的字。
10. 文章移到垃圾桶、還原 → 版本都在；永久刪除 → 版本一起刪（API 404，資料庫沒有它的列）。
11. 超過 30 版 → 只留最新的 30 版（用 API 還原 32 次，還原一定留一版）。
12. 手機寬度：清單 → 那一版 → ‹ 回清單 → 還原。
13. 「同步與備份」顯示版本歷史的大小。
14. 隱私（加在 `privacy`）：訪客打三個 API 同一個 401；只讀 token 能列出與讀一版、還原 403；試用版（`trial`）API 404、⋯ 沒有入口。
15. 效能（`perf`）：首頁、畫布、閱讀頁不下載 `ArticleHistory`。

單元測試：`article-parts`（接回去一字不差、去重）、`article-history`（合併規則、超過 30 版與 2 MB 的丟法）、repository（留版本、丟段落、永久刪除時一起刪）、routes。
