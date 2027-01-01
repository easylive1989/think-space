# 0144. 從文章的選單插入白板

- 狀態：採用
- 日期：2027-01-01
- 相關：[0048](0048-article-card.md)（文章卡）、[0080](0080-send-quote-to-article.md)（送到…）

## 背景

文章卡原本只能從白板這邊放：打開白板、搜尋文章、按「加到這個白板」。開發者讀文章時想直接放到白板上，要求在文章的「⋯」選單加一條「插入白板」。

## 決定與做法

- 文件裡每篇文章（markdown、HTML、PDF）的「⋯」選單在「移到資料夾…」下面多一項「插入白板…」，打開 `reader/PlaceArticleDialog.tsx`（原生 `<dialog>`）：自由白板最近改過的在前，可以打字找。已經有這篇文章卡的白板標「已在此白板」，不能選（從文章的「被提到」裡 kind `reading` 的那幾列得知）。心智圖等圖表白板放不了卡片，不列出。收件匣的文章沒有這一項：它要先放到文件才有得提及。
- 放進去的是一般的文章卡，只記文章的 id，文章本身不變。
- 伺服器 `POST /api/spaces/<id>/articles` `{ articleId }`（只有擁有者，訪客同一個 401，已加進 e2e `privacy`）→ `CanvasService.placeArticle`：在同一個 transaction 裡讀白板、算位置（現有內容的右邊，和畫線卡一樣）、存檔。位置由伺服器算，所以不用先下載整個白板，也不會蓋掉別人剛放的東西。白板上已經有就回 409 `already_in_space`，圖表白板回 409 `wrong_board_kind`，找不到文章回 404 `article_not_found`。
- 對話框收到 `already_in_space` 時當成已經放好：上一次其實成功了，或另一個分頁剛放過。
- 把白板嵌進文章內文是另一件事，照舊在編輯時打 `[[`（[0057](0057-article-board-embed.md)）。
- e2e：`npm run e2e -w web -- place-article`。
