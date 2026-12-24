# Task 1：文章裡的圖片（實作計畫）

設計見 [2026-11-08-blog-design.md](../specs/2026-11-08-blog-design.md) 的 Task 1。

1. 測試確認現有的問題：編輯器沒有圖片節點，`roundTripMarkdown("![說明](網址)")` 會變成「說明」，編輯任何一篇有圖片的文章（剪下來的網頁也是）存檔後圖片就不見了。
2. 編輯器加 `@tiptap/extension-image`（3.32.0，跟 core 同一版，`inline: true`：markdown 的圖片是 inline，清單裡、文字旁的圖片才留得住）。`web/test/markdown.test.ts` 的 round-trip 加上圖片。
3. 上傳：`reader/article-images.ts` 的 `insertImages` 依序上傳（沿用 `POST /api/files`），插成 `![](/api/files/<id>/display)`；失敗的略過並計數。編輯器的貼上、拖進來，與工具列的「圖片」按鈕都走它；上傳中狀態寫「上傳圖片中…」，失敗顯示幾張沒傳成功。
4. 動圖：`files/process.ts` 讀到多於一格的圖片時整個轉成 animated WebP（縮圖仍是第一格），太大就再縮到 1024、640。
5. 訪客：`file-store.ts` 的 `isPublic` 多查 `PUBLIC_ARTICLE_SQL`（公開、沒刪除、內文含 `/api/files/<id>/` 的文章）。只掃公開文章，數量是部落格那些。
6. e2e：新情境 `article-images`（按鈕上傳、貼上、編輯後圖片還在、GIF 有三格、訪客看得到、隱藏後和不存在的檔案一樣 404）；跑 `reader`、`article-public`、`privacy`、`images`、`translate` 確認沒有壞掉。
