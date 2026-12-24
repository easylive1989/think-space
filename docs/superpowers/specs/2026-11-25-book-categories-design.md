# 書庫的類型可以自己管理（2026-11-25）

Paul 的要求：「書庫應該也要可以自己新增刪減分類」，並請 Claude Design 重新設計頁面。設計稿（Claude Design「書庫與分類管理」）有兩個方案，Paul 選了 **方案 A：類型列＋「管理類型」對話框**（方案 B 是左邊一欄類型）。

## 行為

- 類型是擁有者管理的一份清單，有順序：新增、改名、排序（↑↓）、刪除。書架照這個順序分段，「未分類」固定在最後；清單以外的類型（CLI 或舊的頁面直接寫給書的）排在清單後面，下次讀清單時自動加進去。
- 類型列：「全部」、每個類型（含沒有書的，數字 0、虛線框）、「未分類」（有書時），最後是「管理類型」。點沒有書的類型寫「「X」還沒有書」。`?category=` 是改名或刪掉的類型時照舊顯示全部。
- 管理類型：原生 `<dialog>`（`showModal`、`closedby="any"`，按外面、Esc、「完成」關掉）；點名稱改名（Enter 存、Esc 取消）；名稱和別的類型一樣寫「已經有這個類型了」；「未分類」不能當名稱。手機上是底部抽屜，按鈕 40px。
- 刪除：沒有書的直接刪；有書的先問「移到」哪裡（預設「未分類」，也可以選別的類型），書不會被刪。
- 書的類型（新增書、書的資訊頁、電子書的「類型…」）從打字改成選單：未分類、各類型、「＋ 新增類型…」（就地輸入新的名稱，建立後選上）。

## 資料

- schema v47：`book_categories(id, name UNIQUE, position)`。升級時把現有書（`listed_books`、`books`，沒刪掉的）的類型照當時書架的順序放進去（本數多到少，一樣多照名稱）。
- 書照舊存類型名稱（`listed_books.category`、`books.category`），所以部落格的 `/api/public/books`、CLI、MCP 都不用改。改名與刪除在同一個 transaction 裡改掉每本書的 `category`，書的 `version` +1（開著的頁面再存會 409、換成最新的），`updated_at` 不動（書架的排序不變）。
- 規則在 `server/src/domain/book-category.ts`，`application/book-category-service.ts`、`infrastructure/sqlite/book-category-repository.ts`、`http/book-category-routes.ts`。

## API（只有擁有者，訪客同一個 401）

- `GET /api/book-categories` → `BookCategoryRecord[]`（`{ id, name, books }`，照順序；`books` 是書架上的本數，連著書的電子書算那本書，所以只看書的類型）
- `POST /api/book-categories` `{ name }` → 201；空白或「未分類」400 `invalid_name`，重名 409 `category_taken`
- `PATCH /api/book-categories/<id>` `{ name }`：連書一起改名；404、409 `category_taken`
- `PUT /api/book-categories/order` `{ ids }`：必須剛好是全部的類型，不然 409 `category_order_changed`
- `DELETE /api/book-categories/<id>?moveTo=<id>`：204；`moveTo` 不是另一個類型 400 `no_such_category`

## 測試

- 單元：`server/test/domain/book-category.test.ts`、`server/test/http-book-categories.test.ts`（含升級）、`web/test/shelf-sections.test.ts`、`web/test/books-page.test.tsx`。
- e2e：`books`（新增、重名、0 本的類型、改名連書與部落格、舊的 `?category=`、排序與重新整理、從資訊頁新增、刪除併到別的類型與到未分類、手機的底部抽屜），隱私在 `privacy`。
