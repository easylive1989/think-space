# 文章卡：實作計畫

設計見 [2026-11-23-article-card-design.md](../specs/2026-11-23-article-card-design.md)。每一步先寫會失敗的測試。

1. shared：`ELEMENT_KINDS` 加 `reading`（文章卡；`article` 已經是文章摘要的 kind）；`elements.ts` 的 `ARTICLE_CARD_SIZE`、`articleCardContent`、`articleCardOf`、`buildArticleCard`，`TYPES_OF_KIND`；`links.ts` 的 `elementLabel`（「文章卡」）、`ArticleSummary.excerpt`，`article-excerpt.ts` 的 `articleExcerpt`；`space-reading.ts`、`export-canvas.ts`。
2. server：`domain/article-card.ts` 的 `planArticleCards`，接在 `CanvasService.save`；`validation.ts` 只收 `embeddable`；`element-index.ts` 不索引；`relations.ts` 的 `lookup` 帶 `excerpt`（訪客用 redact 過的內文）；匯出的 lookup。
3. web：`element-mapping.ts`（`articleOf`、`toInput`、`cardData`）、`canvas/ArticleCardView.tsx`、`new-card.ts` 的 `newArticleCard`、`CanvasPage.tsx` 的 `addArticle`／`articlesHere`、`SearchDialog`／`SearchResults` 的文章「加到這個白板」、`styles.css`。
4. e2e：`article-card` 情境；`privacy`、`perf` 加上文章卡。
5. 文件：CLAUDE.md、`docs/cli.md`（`think read` 的 kind）。
