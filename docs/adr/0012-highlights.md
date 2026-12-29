# 0012. 畫線（highlight）與畫線卡

- 狀態：採用（訪客的分支由 [0129](0129-no-visitor-branches.md) 拿掉）
- 日期：2026-10-31
- 相關：設計文件 [2026-10-31-highlights-design.md](../superpowers/specs/2026-10-31-highlights-design.md)（[`3bc1bd23`](https://github.com/easylive1989/think-space/commit/3bc1bd23)，2026-10-31）

## 背景

在文章與書裡畫線，畫線可以放上白板成為卡片；以前的「摘錄」併進畫線。

## 決定與做法

**畫線（highlight）：**
- 一段引文和顏色（黃是預設，另有綠、藍、粉紅）：在閱讀器裡畫的（文章、PDF、EPUB），或在 space 裡手動打的（例如紙本書）。`highlights` 表（schema v17，從 `passages` 搬過來，摘錄的 id 不變，以前便利貼裡的 `[[摘錄 id|…]]` 照樣打得開；`passages` 表保留不動、沒有人讀寫，回滾到舊版時舊版照樣寫它：每次開資料庫都把還不是畫線的摘錄補成畫線，`db/schema.ts` 的 `bringOverPassages`）。`HighlightRecord`：`quote`、`color`、`doc?`（書或文章）、`locator?`、`where`（「p.12」、章名、手動填的位置）、`source?`（手動打的出處，和 `doc` 二選一）、`version`。規則在 `domain/highlight.ts`。
- 有 `locator` 是閱讀器畫的，只能改顏色（改別的回 400 `locked`）；沒有就是手動的，可改引文與出處。改與刪的畫面只在卡片頁（2026-11-24，見「卡片牆」）與閱讀器。改要帶 `base`（不對回 409 `conflict`，帶目前的畫線）。刪書或文章時畫線留著，出處顯示「已刪除」；書名、標題改了，畫線的標籤與搜尋索引跟著變。
- 畫線卡：元素 kind `quote`（`embeddable`），`card_id` 就是畫線 id，所以沿用共用卡片的 `placements`、`card_revision`、`remote-cards.ts`、`elementSeenBy`。文字一律以畫線為準：`shared/src/elements.ts` 的 `quoteCardContent` 產生「引文＋`\n\n— `＋出處」（書或文章的出處是提及 `[[畫線 id|書名 p.12]]`，點了開 `/books/<id>?at=<畫線 id>` 或 `/read/<id>?at=…`；手打的出處照字；引文與手打的出處裡的 `[[`、`{{` 跳脫），`customData` 是 `{ kind: "quote", color?, sourced? }`（沒有 `color` 是黃色）。`CanvasService.save` 用 `domain/highlight-card.ts` 的 `planHighlightCards` 蓋掉畫布送來的內容，只採用位置、大小、旋轉、z-order、框。
- 畫線卡只有伺服器會建：`POST /api/spaces/<id>/highlights`（`HighlightService.place`；入口是閱讀器的「送到…」與「放進白板」、space 的「畫線」對話框、搜尋的「加到這個 space」）；一個 space 只放一張（409 `already_in_space`）。畫布上複製出來的（貼上、再製、Alt 拖）就地變成同色的便利貼（`canvas/quote-cards.ts`）。畫線卡不能打字：雙擊只是打開它（Excalidraw 的 active embeddable），可以捲動長的引文、選字複製。不能解除共用；CLI 只能移動、改大小、放進框、刪除這一張（`think read` 列成 `kind: "quote"`）。
- 改畫線（`HighlightService.edit`）在同一個 transaction 重寫每個副本（已刪除的也改，擋住舊的 undo），被改到的 space bump `card_revision`。刪畫線（`HighlightService.remove`）把每張卡一起刪掉、bump 那些 space 的 `revision`；在 space 裡刪卡只刪那一張。
- 閱讀器（`web/src/highlights/`）：選取文字出現 `HighlightMenu`（四個顏色、「送到…」開對話框問要送到白板或文章；右邊的面板開著能放畫線的白板或文章時，前面多一個「放進白板」或「放進文章」，見 [0080](0080-send-quote-to-article.md)），點到畫好的畫線出現同一個選單加「刪除」（有卡時先 `confirm` 列出在哪些 space）。右欄「畫線」分頁（`HighlightList`，依位置排，`order.ts`）；資料由 `use-doc-highlights.ts` 管（改顏色撞到衝突就換成最新的；同一段字、同一個位置再畫一次就是原本那條，只改顏色；換書或文章時上一本的回應不會混進來）。手動的畫線不畫在書或文章上。`?at=<畫線 id>` 捲到那裡並閃一下，再用 `replaceState` 拿掉。
  - 文章與 PDF 用 CSS Custom Highlight API 畫（`paint.ts`，`::highlight(think-hl-<顏色>)` 與閃一下的 `think-hl-focus`），不改 DOM、不打斷選取；點擊用 range 的 client rects 判斷（`rangeAt`）。
  - 文章的位置是 `ArticleLocator`：去掉空白的渲染文字裡的起點與前後各 32 字（`article-anchor.ts`）；每次渲染後用 `anchorQuote` 找回（前後文最像的，一樣像就選最接近原位置的），找不到就是「原文已改」。
  - PDF：每頁 `textlayerrendered` 時在那頁去掉空白的文字裡找（`books/pdf-highlights.ts`）；跨頁的找頁尾那一段再找下一頁開頭。
  - EPUB：foliate-js 的 annotation（`draw-annotation` 用 `Overlayer.highlight`）；點擊時在 iframe 裡用 CFI 的 range 判斷。
- 搜尋與提及：畫線進 `search_docs`（引文＋出處＋where；畫線卡元素不進），全域搜尋的「畫線」區是 `SearchResult.highlights`；`[[` 候選在書之後列畫線、不列畫線卡；提及摘要 `kind: "highlight"`（`HighlightSummary`，開哪裡由 `shared/src/links.ts` 的 `highlightTarget` 決定）。都只有擁有者。
- 文章裡的畫線引用（2026-12-15，開發者的要求：「劃線的 inline 放到文章中顯示成 quote，但要跟文章自己的 quote 有區別」，在三個方案裡選了「螢光筆」）：一段裡只有一個畫線提及（`[[畫線 id|…]]` 單獨一段）時，閱讀檢視與編輯器把它畫成引用，句子中間的照舊是連結；存的 markdown 不變，匯出、GitHub、Obsidian 照舊是那一行。樣子刻意和文章的引言（左邊一條線）不同：沒有線，前面一個畫線顏色的引號，襯線字、字的下半段塗上畫線的顏色（像在書上畫過），最多 6 行；下一行是出處（畫線的標籤：書名 p.頁數、文章標題），整塊點了照提及開（`highlightTarget`，捲到那條畫線閃一下）；書或文章刪了，引文照樣顯示、出處「已刪除」、不能點。引文全文：`/api/elements/lookup`（`excerpts`）的 `HighlightSummary` 多帶 `text`（只有擁有者，訪客照舊 `private`）；還沒拿到全文的照舊是連結。閱讀檢視是 `cards/highlight-quote.ts`（在 `renderMarkdown` 清過的 HTML 上換掉那一段，引文與出處跳脫）；編輯器是 `cards/highlight-quote-editor.ts`（ProseMirror decoration：那一段加 `hq-paragraph`、蓋上同樣的引用；~~游標在那一段時拿掉、顯示原本的提及可改~~，已由 [0087](0087-highlight-quote-editing.md) 取代：引文一直顯示，點了選取整塊）。e2e：`npm run e2e -w web -- highlight-quotes`。
- 設計見 [docs/superpowers/specs/2026-10-31-highlights-design.md](../superpowers/specs/2026-10-31-highlights-design.md)。
