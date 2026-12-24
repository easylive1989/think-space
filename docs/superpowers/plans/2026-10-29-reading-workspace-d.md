# 閱讀區 PR D：畫線送到 space（實作計畫）

設計見 [2026-10-29-reading-workspace-design.md](../specs/2026-10-29-reading-workspace-design.md) 的 PR D。

1. `shared`：`buildQuoteCard(existing, { quote, articleId, title })`，先寫測試（位置、index、跳脫、長度上限、高度）。
2. `web`：`SendToSpaceDialog`（列出 space、送出、成功後連到 space、失敗說明），測試用假 API。
3. `web`：`ArticleView` 監聽 `selectionchange`，選取在內文裡時顯示「送到 space」；送出後側欄的反向連結重新整理。
4. e2e `reader`：選一段 → 送到 space → 該 space 多一張含提及的便利貼、在現有元素右邊 → 反向連結出現。
5. 文件：CLAUDE.md、backlog。
