# 0048. 文章卡：把文章放進白板

- 狀態：採用
- 日期：2026-11-23
- 相關：設計文件 [2026-11-23-article-card-design.md](../superpowers/specs/2026-11-23-article-card-design.md)（[#220](https://github.com/easylive1989/think-space/pull/220)，2026-11-23）

## 背景

白板上要能引用文件裡的文章。

## 決定與做法

**文章卡（2026-11-23，開發者的要求：把閱讀區的文章當成卡片放進白板）：**
- 照白板卡的做法：元素 kind `reading`（`embeddable`，link `thinkspace://card/<id>`；**不叫 `article`**，提及摘要的 `kind: "article"` 已經代表文章本身），`customData` 是 `{ kind: "reading", article: <文章 id> }`，`text` 是沒有名稱的提及 `[[<文章 id>|]]`，所以那篇文章的「被提到」列出它（名稱「文章卡」）。**卡片只記 id**：標題、資料夾與說明在畫的時候用 `lookup` 查；`GET /api/elements/lookup` 的文章摘要多帶 `excerpt`（`shared/src/article-excerpt.ts` 的 `articleExcerpt`：有摘要用摘要，沒有用內文開頭的字，HTML 文章用 `htmlText`，一行、最多 120 字；`relations.ts` 的 `lookup(…, { excerpts: true })` 只有這個 API 帶，搜尋與被提到不帶）。伺服器存檔時用 `domain/article-card.ts` 的 `planArticleCards` 蓋成只有那個 id（沒有合法 id 的當衝突擋掉）；不進搜尋索引、不在 `[[` 候選、不能共用、不能打字，卡片牆不列。預設 260×180（`ARTICLE_CARD_SIZE`，`buildArticleCard`）。
- 畫布：`canvas/ArticleCardView.tsx`（資料夾路徑、標題（點了打開文章，白板面板裡就在左邊開）、灰字說明；已刪除寫「已刪除的文章」，看不到的與不存在的一樣寫「找不到這篇文章」）。入口是白板裡全域搜尋的文章那一列「加到這個白板」（這個畫布已有就「已在此白板」，只在畫面上擋）。`think read`／`read_space` 列成 `{ kind: "reading", article }`；匯出是「文章：標題」的圓角矩形、`link` 指到 zip 裡那篇文章。
- 訪客：什麼都看不到（`lookup` 對訪客是 401）。e2e：`npm run e2e -w web -- article-card`，隱私在 `privacy`、效能在 `perf`（500 元素裡 20 張文章卡）。設計見 [docs/superpowers/specs/2026-11-23-article-card-design.md](../superpowers/specs/2026-11-23-article-card-design.md)。
