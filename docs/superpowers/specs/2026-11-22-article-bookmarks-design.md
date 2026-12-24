# 文章裡的書籤（連結卡）

2026-11-22，Paul 的要求：「文章中的連結形式可以支援兩種嗎？單純的文字連結和……」，選了「像 Notion 的 bookmark」：左邊是圖，右邊是標題、兩行說明、網址的一張卡。

## 要做的

文章裡的連結有兩種：一般的文字連結（和現在一樣），與**書籤**。

- 在空的一行貼上一個網址：照樣先變成文字連結，旁邊跳出小選單「文字連結／書籤」；按「書籤」把那一行換成書籤，按別的地方、繼續打字或「文字連結」就照舊。
- 工具列「連結」的小框多一個「書籤」：游標沒有選字、不在連結裡時，把輸入的網址放成書籤。
- 編輯器裡的書籤上有「轉成文字連結」（換成一段寫著標題（沒有就網址）的連結）與「移除」；選取後 Backspace／Delete 一樣刪掉，Ctrl/⌘+Z 回來。
- 試用版沒有書籤（沒有圖片、沒有抓網頁），兩個入口都不出現。

## 存法：一段特殊的引言

```markdown
> [!BOOKMARK] https://zh.wikipedia.org/zh-tw/%E5%B8%95…
> ![](/api/files/<id>/display)
> **帕斯卡的賭注 \- 維基百科**
> 論證認為，理性的個人應該相信上帝存在…
```

- 第一行是記號與網址（http(s)，不含空白與 `<>()[]{}` 等，`shared/src/bookmark.ts` 的 `bookmarkAddress`）。之後依序是：圖（可以沒有，只收網站自己的圖 `/api/files/<id>/display`）、粗體的標題（可以沒有）、一行說明（可以沒有）。標題與說明裡 markdown 會吃掉的符號用反斜線跳脫（`[[`、`{{` 因此不會變成提及、變色）。標題最多 200 字、說明最多 300 字、換行變空白。
- 不合這個格式的 `[!BOOKMARK]` 引言就是一般的引言，照字顯示。
- 為什麼是引言：GitHub 照字顯示記號與網址、下面是圖、粗體標題與說明；Obsidian 把它當成標題是網址的 callout。匯出不用改（圖片照舊換成相對路徑）。CLI、connector、AI 讀寫的都是這份 markdown，沒有新的 API 給它們。
- 公開文章：圖是 `/api/files/…`，`file-store.ts` 的 `PUBLIC_ARTICLE_SQL` 本來就讓公開文章內文裡的圖給訪客看；文章隱藏或刪掉後和不存在一樣 404。**訪客打開文章時不連任何外站**（圖已經在網站上）。

## 抓標題、說明、圖

`POST /api/bookmarks/preview`（`{ url }` → `{ url, title, description, image? }`，只有擁有者，訪客同一個 401；試用版 404）：

- `application/bookmark-service.ts`（只認得 `BookmarkReader`）：讀網頁、找 `og:title`／`twitter:title`／`<title>`、`og:description`／`twitter:description`／`description`、`og:image`／`twitter:image`（相對網址照頁面的網址補完，只收 http(s)）。抓網頁走 `safe-fetch.ts`（和存網址一樣的限制：擋私有網段、10 秒、2MB），讀 HTML 在 `parse-worker.ts` 裡用 linkedom（`infrastructure/web/page-preview.ts`）。
- 圖：一樣經 `safe-fetch.ts`（只收 `image/*`、最多 10 MB）抓下來，走 `processImage` 存成一般的 `files`（備份到 R2、算進帳號空間）。存之前用 `reserveUpload`；空間滿了、圖抓不到或格式不對就沒有圖，書籤照建。
- 網址不合法回 400 `invalid_url`；網頁抓不到（擋下的位址、逾時、不是 HTML、忙）回 200 與只有網址的書籤（`title`、`description` 是空的），畫面不用另外處理失敗。
- 伺服器**不改文章**：放進編輯器的書籤和打的字一樣，按「完成」才存。

## 畫面

- 閱讀檢視、訪客的公開文章、編輯器同一個樣子（`styles.css` 的 `.bookmark`）：無框、和全站卡片同一個圓角與陰影（以 Notion 的截圖為準：左邊圖 16:10，右邊標題（粗體一行）、說明（灰字兩行）、網址（灰字一行，解碼後的、太長截掉））。沒有圖時只有右邊；沒有標題時標題是網址。窄的時候（< 560px）圖在上面。
- 閱讀檢視的整張卡是 `<a target="_blank" rel="noopener noreferrer">`，在新分頁開。
- 搜尋與摘要（`markdown-text.ts`）：記號那一行只留網址；翻譯與文章 AI 的 `protect` 把記號那一行整行換成佔位符。

## e2e（Paul 2026-11-22 確認）

新情境 `article-bookmark`：
1. 在空行貼上網址，選「書籤」→ 圖、標題、說明、網址；按「完成」、重新整理還在，存下來的是上面的格式。
2. 選「文字連結」→ 一般連結，和現在一樣。
3. 點書籤在新分頁開原網址。
4. 網頁抓不到 → 只有網址的書籤，編輯器照常。
5. 書籤轉成文字連結、移除，Ctrl/⌘+Z 回來。
6. 手機寬度：圖在上、頁面不能左右滑。

加在既有情境：`privacy`（訪客看得到公開文章的書籤與圖、沒有外站請求；隱藏後圖 404；`/api/bookmarks/preview` 對訪客 401）、`export`（書籤的圖在 zip 裡、markdown 是相對路徑）、`trial`（沒有「書籤」）。
