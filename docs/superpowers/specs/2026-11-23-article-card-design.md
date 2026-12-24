# 文章卡：設計

2026-11-23，依 Paul 的要求：把閱讀區的文章當成一張卡放進白板。照白板卡（[設計](2026-11-07-board-card-design.md)）的做法：卡片只記文章 id，名稱與說明在畫的時候查。

在這之前只能在便利貼裡寫 `[[文章]]`，或送一段畫線；這兩個做法照舊可用。

## 規則

- 新的元素 kind `reading`（`ELEMENT_KINDS`、`WRITABLE_ELEMENT_KINDS` 加上；不叫 `article`，因為摘要的 `kind: "article"` 已經代表文章本身，和白板卡不叫 `space` 同一個理由）。和白板卡一樣是 `embeddable`：link `thinkspace://card/<id>`，`customData` 是 `{ kind: "reading", article: "<文章 id>" }`，`text` 是沒有標籤的提及 `[[<文章 id>|]]`。建立用 `shared/src/elements.ts` 的 `buildArticleCard`。預設 260×180（`ARTICLE_CARD_SIZE`）。
- **標題、資料夾、說明不存在卡片裡**，畫的時候用 `lookup`（和提及同一個 `mentionResolver`，一次批次查）。`ArticleSummary` 在 `GET /api/elements/lookup` 多帶 `excerpt?`：文章的「摘要」（`summary`），沒有就是內文開頭的字（`shared/src/article-excerpt.ts` 的 `articleExcerpt`：markdown 用 `markdownAsText`、HTML 文章用 `htmlText`，空白併成一個、最多 120 字）；沒有字就不帶。訪客的說明由拿掉看不到的提及標籤之後的內文算（和讀公開文章一樣的 `redact`）。只有這個 API 帶（`lookup(…, { excerpts: true })`），搜尋結果、`[[` 候選、被提到不帶。
- 因為 `text` 是提及，`element_links` 照常記：文章的「被提到」列出這張卡（只有擁有者），名稱是「文章卡」（`elementLabel`）。文章卡不進搜尋索引（`element-index.ts`，和白板卡、畫線卡一樣），也不在 `[[` 候選裡。
- 伺服器存檔時把 `article` 的內容蓋成它該有的樣子（`domain/article-card.ts` 的 `planArticleCards`）：`text` 一律 `[[<customData.article>|]]`、`customData` 只留 `kind`、`article`、link 是卡片的；`article` 不是合法 id 的當衝突擋掉。不檢查文章在不在（不在就畫成「已刪除」或「找不到」）。
- 不能共用（`canShare` 不收）、不能打字、雙擊沒有作用。可以移動、改大小、旋轉、放進框、刪除；複製貼上是另一張指到同一篇的文章卡（無害，不擋）。
- 卡片牆（`/cards`）不列（`CARD_KINDS` 本來就只列便利貼、嵌入、畫線卡）。`think read`／`read_space` 列成 `{ kind: "reading", article }`。匯出的 `.excalidraw` 是圓角矩形加「文章：標題」，`link` 指到 zip 裡那篇文章的檔案。

## 隱私

- 訪客開公開的白板：文章公開就有標題與說明（不帶資料夾），點了打開 `/read/<id>`；隱藏、刪除、不存在的 `lookup` 一律同一個 `private`，卡片畫成同一個「找不到這篇文章」，不能點。
- 訪客拿到的元素裡只有文章的 id（`customData.article` 與 `[[id|]]`），和便利貼裡提到隱藏文章一樣，id 本身分不出隱藏與不存在。

## 畫面

- 卡片（`canvas/ArticleCardView.tsx`，由畫布自己畫，和白板卡同一個圓角與陰影）：上面一行是文章 icon 與資料夾路徑（只有擁有者；沒有資料夾或訪客寫「文章」），中間是標題（按鈕，點了打開文章，和提及走同一條路：在閱讀時的白板面板裡就在左邊打開），下面是灰字說明（超過的截掉）。擁有者看到「已刪除的文章」（灰、不能點）；看不到的與不存在的一律「找不到這篇文章」。
- 入口：白板裡的全域搜尋，「文章」那一列加上「加到這個白板」（`SearchResults.tsx`）。放在畫面中間、選取起來。這個白板裡已經有指到這篇的文章卡時，顯示「已在此白板」（只看這個畫布）。

## 效能

- 打開白板時所有文章卡（和提及）的摘要一起在一次 `lookup` 查。perf 情境的 500 元素白板裡放 20 張文章卡，打開仍要 1 秒內。

## 不做

- CLI、connector 新增文章卡（它們讀得到、能移動與刪除，但沒有新增的指令）、白板 AI 放文章卡。
- 卡片上的封面圖。

## 測試

- 單元：`shared` 的 `buildArticleCard`、`articleExcerpt`；`test/domain/article-card.test.ts`；`http-elements`（存文章卡、`element_links`、不進搜尋）；`relations`（`lookup` 帶 `excerpt`，訪客隱藏＝不存在、訪客的說明拿掉看不到的標籤）；`web` 的 `ArticleCardView`。
- e2e：新情境 `npm run e2e -w web -- article-card`：
  1. 在白板裡搜尋文章，按「加到這個白板」，卡片有標題、資料夾、開頭幾行，點標題打開文章。
  2. 白板上已經有這篇的卡時，搜尋結果顯示「已在此白板」。
  3. 文章改名、改內容後重新打開白板，卡片是新的標題與開頭；有摘要時用摘要。
  4. 文章刪掉後卡片寫「已刪除的文章」、點不開，畫布照常。
  5. 文章的「被提到」列出這張卡。
  6. 重新整理後卡片還在；卡片牆不列。
  7. HTML 文章也能放，說明是畫面上的字。
  8. 閱讀時的白板面板裡點卡片，文章在左邊打開。
- `privacy`：訪客開公開的白板，指到隱藏文章與不存在文章的兩張卡長得一樣、`lookup` 一樣、拿不到標題與內容；文章公開後看得到標題與說明（說明裡看不到的提及標籤被拿掉），點了打開 `/read/<id>`。
- `perf`：500 元素的白板裡加 20 張文章卡，打開仍要 1 秒內。
