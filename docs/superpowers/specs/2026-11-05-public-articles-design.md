# 文章公開／隱藏：設計

2026-11-05，依 Paul 的要求：文章也可以公開或不公開，預設不公開。這次只做單篇；公開整個資料夾之後另外設計。

## 規則

- `articles.is_public`（schema v26，預設 0）。新文章（筆記、剪下來的、存網址存的、收件匣存的）與 migration 前的文章一律隱藏。
- 改公開或隱藏：`PATCH /api/articles/<id>` 帶 `isPublic`（只有擁有者）。和搬資料夾、設音檔一樣不用 `base`、不 bump `version`、不改 `updatedAt`（`domain/article.ts` 的 `setArticlePublic`），會同步到 Notion。
- 誰看得到：`domain/viewer.ts` 的 `canSeeArticle(viewer, article)`：擁有者都看得到，訪客只看得到公開的。
- 訪客只能 `GET /api/articles/<id>`（`ReadingService.readArticle`）：公開的回文章，隱藏的與不存在的回同一個 404 `not_found`。訪客拿到的（`articleSeenBy`）沒有 `folderId`、`playedTo`；內文與譯文裡提到訪客看不到的東西，標籤被拿掉（`[[id|]]`，和卡片一樣）。其他文章與資料夾的 API（清單、編輯、刪除、被提到、翻譯、逐字稿、播到哪）對訪客照舊是同一個 401。
- 提及：`lookup` 公開文章給訪客摘要（`folderPath` 一律 `""`），隱藏的與不存在的一樣 `private`。公開白板的卡片提到公開文章，訪客點得到。畫線仍只有擁有者，畫線卡的出處照舊隱藏。
- Notion：「Think Articles」的 `Public` checkbox（`SCHEMA_VERSION` 15），重建時還原。
- CLI：`think article update <文章> --public`／`--private`。

## 畫面

- 擁有者：文章工具列「⋯」左邊一顆 🔒／👁（`ArticleTop`，按了是選單：改成公開／改成隱藏、複製連結）；手機放在「⋯」裡（「改成公開」「改成隱藏」）。目錄樹裡公開的文章後面有 👁（`.tree-public`）。複製連結的提示會說訪客打不打得開。
- 訪客：`/read/<id>`（`App.tsx` 的 `ReadPage` → lazy 載入的 `reader/VisitorArticle.tsx`）只有文章本身：沒有目錄、右欄、導覽列、編輯、翻譯、選字選單、被提到。影片與 podcast 可以播，不記播到哪（`ArticleView` 的 `visitor`）。有譯文時有「原文／中文」切換。隱藏或不存在的顯示「找不到這篇文章」（`NotFoundPage`，和白板一樣）。`/read`（沒有 id）照舊是「閱讀區只有擁有者能使用」。

## 不做

- 公開整個資料夾、訪客逛閱讀區或搜尋文章。

## 測試

- 單元：`test/domain/article.test.ts`、`http-reading.test.ts`（訪客讀公開文章、隱藏＝不存在、提及標籤、lookup）、`db.test.ts`（v26）、`notion-schema.test.ts`、`rebuild.test.ts`、`cli-reading.test.ts`、`web/test/reader.test.tsx`（`ArticleTop`）。
- e2e：`npm run e2e -w web -- article-public`（預設隱藏、改公開、複製連結、訪客閱讀頁、隱藏＝不存在、卡片提及、譯文、podcast、手機）；`privacy` 加上公開文章（沒有資料夾、沒有播到哪、提及不洩漏、其他 API 401、公開又隱藏＝不存在、lookup）。
