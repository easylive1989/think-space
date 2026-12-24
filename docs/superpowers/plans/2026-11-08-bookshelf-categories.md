# 書庫封面卡片與類型：實作計畫

設計：[2026-11-08-bookshelf-categories-design.md](../specs/2026-11-08-bookshelf-categories-design.md)

1. **電子書的類型（伺服器）**：先寫失敗的測試（`test/domain/book.test.ts` 的 `editBook`、`http-books.test.ts` 的 PATCH category、`notion-books.test.ts` 的 `Category`），再加 schema v32、`BookRecord.category`、repository、sync-store、Notion mapping 與 `SCHEMA_VERSION` 17。
2. **沒有檔案的書的封面（伺服器）**：測試 `PUT /api/listed-books/<id>/cover`（擁有者成功、訪客 401、不是圖片 415）、`listPublic` 不帶封面、封面圖訪客 404；再實作。
3. **分段（網頁）**：`web/test/shelf-sections.test.ts` 先寫，再寫 `books/shelf-sections.ts`。
4. **畫面**：書庫頁的 chip、分段、卡片、類型對話框、datalist；資訊頁的封面上傳。
5. **e2e**：`books`（案例 1–9）與 `privacy`（案例 10–11），見 thread 裡 Paul 確認的清單。
6. 文件：CLAUDE.md 的書庫段落。
