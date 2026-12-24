# 書庫：封面卡片與依類型分類（2026-11-08）

Paul 的要求：沒有檔案的書（從 Notion 書架搬來的 173 本）也畫成像電子書那樣的封面卡片，依「類型」分類；有檔案的電子書做成一樣的格式。

## 決定（Paul 2026-11-08 確認）

1. **封面**：沒有檔案的書沒封面時，用電子書沒封面時的配色色塊（`coverFor(id)`）加書名。資訊頁可以上傳一張封面圖（走既有的 `files`，和電子書的封面一樣縮圖）。不用 ISBN 去外面抓。
2. **電子書也有類型**：`books.category`（schema v32），在卡片的 ⋯ 選單「類型…」改，和改名一樣帶 `base`、bump `version`。同步到 Notion「Think Books」的 `Category`（`SCHEMA_VERSION` 17），從 Notion 重建時讀回來。
3. **分類呈現**：一個類型一段（段標題：類型與本數），電子書和沒有檔案的書混在同一段的網格裡。段落照本數多到少，一樣多照名稱，「未分類」永遠在最後。上方一排類型 chip（「全部」與每個類型），選了只看那一段，寫在網址 `?category=`（「未分類」就是 `?category=未分類`）。
4. **同一段裡的順序**：最近讀的在前。電子書看 `readAt`（沒讀過用 `createdAt`）；沒有檔案的書有讀完月份時用那個月的第一天（台北），沒有就用 `updatedAt`。一樣時照書名。
5. **卡片**：封面、書名、作者與狀態（電子書「讀到 81%」，沒有檔案的書「2026-10 讀完」或「讀到 40%」）。封面左下角的標籤：電子書 `EPUB`／`PDF`，沒有檔案的書「紙本」，公開的加 👁。電子書的 ⋯ 有改名、類型、刪除；沒有檔案的書點了開資訊頁，沒有 ⋯。
6. **部落格不改**：`GET /api/public/books` 不帶封面，沒有檔案的書的封面圖對訪客和不存在的檔案一樣 404（`file-store.ts` 的 `isPublic` 本來就只認得白板與公開文章用到的圖）。
7. **新增沒有檔案的書**：按鈕照舊在書庫上方；類型欄位可以從已有的類型選（`<datalist>`，電子書與沒有檔案的書的類型合在一起），也可以自己打。
8. **手機**：和電子書網格一樣一排兩本，分段與 chip 照樣出現。

## 資料與 API

- `books.category TEXT`、`listed_books.cover_file_id TEXT`（同一個 migration v32）。
- `BookRecord.category?`；`PATCH /api/books/<id>` 改成 `{ base, title?, category? }`（至少一個；`category: null` 或空字串拿掉），domain 的 `editBook`。訪客照舊同一個 401。
- `ListedBookRecord.coverFileId?`；`PUT /api/listed-books/<id>/cover`（圖片本身，和 `PUT /api/books/<id>/cover` 一樣）：不 bump `version`、改 `updatedAt`。訪客同一個 401。`listPublic` 不帶 `coverFileId`。
- 沒有檔案的書不同步到 Notion，所以它的封面圖只在 SQLite＋磁碟＋R2（`files` 的 trigger 照常排進 `file_backups`）。

## 畫面

- `web/src/books/shelf-sections.ts`：`shelfItems(books, listed)` 把兩種書變成同一種 `ShelfItem`，`shelfSections(items)` 分段、排序；`categoriesOf` 給 chip 與 datalist。純函式，單元測試。
- `BooksPage.tsx`：拿掉「沒有檔案的書」清單，改成 chip 列＋分段網格（沿用 `.book-list` 的網格與 `.book-row` 卡片）。
- `ListedBookPage.tsx`：頁首加封面（色塊或圖）與「上傳封面」。

## 不做

- 用 ISBN 自動抓封面、部落格書架、CLI 改類型、拿掉已上傳的封面（再傳一張可以換）。
