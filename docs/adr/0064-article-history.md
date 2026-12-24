# 0064. 文章的版本歷史

- 狀態：採用
- 日期：2026-12-05
- 相關：設計文件 [2026-12-05-article-history-design.md](../superpowers/specs/2026-12-05-article-history-design.md)（[#298](https://github.com/easylive1989/think-space/pull/298)，2026-12-05）

## 背景

要能看舊版本、比較差異、還原。

## 決定與做法

**文章的版本歷史（2026-12-05，開發者的要求：看舊版本、比較差異、還原；「仔細思考」空間）：**
- 只有文件裡的 markdown 文章有（收件匣、HTML 文章沒有，API 404）。改內容（標題或內文）時把**改之前**的樣子留成一版（目前的內容就是文章本身）；存在不到 10 分鐘就被擁有者改掉的中間狀態不留，但這篇的第一版、距上一版超過 1 小時、AI 生成套用與復原（`cause: "ai"`）、還原（`restore`）、翻譯／逐字稿／token 的寫入（`other`）一定留（`domain/article-history.ts` 的 `keepsVersion`）。只搬資料夾、改來源網址、音檔、發佈日期與摘要、AI 簡介不算。留版本在 `ArticleRepository.save(article, cause)`／`AnyArticleRepository.save` 裡（同一個 transaction）：網頁的 `PATCH` 有 session 是 `edit`，token 是 `other`；`ReadingService.updateArticle` 的 `ArticlePatch.cause`。
- 儲存（schema v56）：`article_versions`（`at` 是那版內容寫入的時間、`kept_at`、`cause`、`title`、`parts` 是段落 id 的 JSON、`bytes`）與 `article_version_parts`（每篇文章一樣的段落只存一份，`hash` 是 `shared/src/article-history.ts` 的 `partHash`，再比對文字；`articleParts` 在每串空行之後切開，`join("")` 一字不差）。每篇最多 30 版、段落合計 2 MB，超過丟最舊的（至少留一版，`versionsToDrop`），沒有版本用到的段落一起刪。兩張表 `ON DELETE CASCADE`，垃圾桶永久刪除時一起刪；移到垃圾桶時留著。試用版 `createSqliteArticleStores(db, { history: false })`，沒有。
- API（只有擁有者，訪客同一個 401，只讀 token 只能 GET）：`GET /api/articles/<id>/versions`（`ArticleVersionItem[]`，新的在前）、`GET …/versions/<vid>`（加 `body`）、`POST …/versions/<vid>/restore`（`{ base }`，一般的編輯；版本不對 409 `conflict`）、`GET /api/article-history/size`（`{ bytes }`，「同步與備份」的「文章的版本歷史約 N」）。
- 畫面：文章 ⋯ 的「版本歷史…」→ `/read/<id>?history`（`reader/ArticleHistory.tsx`，lazy）：右邊版本清單（「目前的版本」、依天分組、「AI 改之前」「還原之前」「最早的版本」），左邊是選到的那一版和目前比較（沿用 AI 提議的 `reviewOf`、`.proposal-place`、`ai/diff-ranges.ts`，方向是從那一版到現在：紅是之後刪掉的、綠是之後加上的；↑ ↓ 跳到每一處）或「只看這一版」；「還原成這一版」先跳原生 `<dialog>`（取消有 focus，有草稿時提醒）。手機：清單 → 那一版 → ‹ 回清單，還原在底部。舊版本不進搜尋、提及、匯出、問 AI。
- e2e：`npm run e2e -w web -- article-history`，隱私在 `privacy`、`trial`，`bundle-boundaries` 檢查只用 `import()` 載入。設計見 [docs/superpowers/specs/2026-12-05-article-history-design.md](../superpowers/specs/2026-12-05-article-history-design.md)。
