# 0011. 書庫與電子書閱讀器（PDF、EPUB）

- 狀態：採用（訪客的分支由 [0129](0129-no-visitor-branches.md) 拿掉）
- 日期：2026-10-31
- 相關：設計文件 [2026-10-31-ebook-reader-design.md](../superpowers/specs/2026-10-31-ebook-reader-design.md)（[`347adb54`](https://github.com/easylive1989/think-space/commit/347adb54)，2026-10-31）

## 背景

要在同一個地方讀書、畫線、把畫線放上白板。

## 決定與做法

- 程式裡的名稱（2026-11-13，開發者的要求，讓程式和領域詞彙一致）：介面上的「書」（書的資訊，可以沒有檔案）在程式裡是 `Book`（`domain/book.ts`、`BookService`、`BookRecord`、`books/BookPage.tsx`），「電子書檔」是 `Ebook`（`domain/ebook.ts`、`EbookService`、`EbookRecord`、`EbookLocator`、`EbookSummary`、`books/EbookReader.tsx`）。**資料表、API 路徑與 JSON 欄位沒改**：書是 `listed_books`、`/api/listed-books*`，電子書檔是 `books`、`/api/books*`，欄位照舊叫 `bookId`（電子書檔）、`listedBookId`（書），提及的 `kind: "book"` 是電子書檔。

- `/books` 是書架（一格一本：封面、書名、作者、讀到幾 %；依類型分段，見下面「封面卡片與類型」），`/books/<id>` 是閱讀器；和閱讀區分開。只有擁有者能用（`domain/viewer.ts` 的 `canSeeEbook`）。導覽列順序「收件匣、閱讀、書庫、Space、搜尋」；手機打開書時全螢幕、不顯示分頁列（`shell/areas.ts` 的 `shellOf`）。

- `books` 表（schema v16）：標題、作者、`format`（`pdf`、`epub`）、`bytes`、`sha256`、`cover_file_id`、`progress`、`read_at`、`version`。PDF 最多 5,000,000 bytes（`BOOK_MAX_BYTES`，當初是 Notion 免費方案的單檔上限），EPUB 最多 50,000,000 bytes（`EPUB_MAX_BYTES`，2026-12-09 開發者選的：圖多的書常超過 5MB；`ebookMaxBytes(format)`，瀏覽器與伺服器都照格式檢查，伺服器讀 EPUB 的 zip 合計上限跟著放寬到 250 MB）。檔案存在 `FILES_DIR/books/<id>.<pdf|epub>`，伺服器上傳時只看開頭位元組判斷格式（`domain/ebook.ts` 的 `ebookFormatOf`），上傳時不解析書（吃 CPU、可能是惡意檔案；2026-12-05 起 CLI 與 connector 讀內容時才在 worker 裡讀，見「書庫與畫線給 CLI 與 connector」）；書名、作者、封面都在瀏覽器讀（`web/src/books/upload.ts`：PDF 用 pdf.js 畫第一頁，EPUB 用 foliate-js 拿書裡的封面圖、縮到 600 寬），封面走既有的 `files`。同一個檔案（sha256）只存一本，再傳回 `{ existing: true, book }`，書庫顯示「已經在書庫裡了」。

- `GET /api/books/<id>/file`：`ETag` 是 sha256、`immutable` 永久快取、支援 `Range`、從磁碟串流；`Content-Disposition: attachment`＋`nosniff`，直接開網址只會下載。

- 只有改名帶 `base`（不對回 409）、bump `version`。讀到哪（`PUT …/progress`，`{ locator, fraction }`）不做版本檢查、最後寫的為準，只改 `progress`、`read_at`，不動 `version`、`updated_at`；閱讀器位置停 3 秒才送（`books/progress.ts`），離開頁面、切到背景用 `keepalive` 補送。從提及打開畫線只是看一下：停在那頁不記進度，翻走之後才記（`ReaderLocation.atHighlight`，以前叫 `atPassage`）。書庫依 `COALESCE(read_at, created_at)` 排。

- 位置（`EbookLocator`）只存位置不存內容：PDF 是 `{ kind: "pdf", page, offset }`（offset 是那頁捲到哪，0–1），EPUB 是 `{ kind: "epub", cfi }`。EPUB 的 `fraction` 是 foliate-js 給的（看到的這頁的結尾），PDF 是畫面頂端。

- 書裡的畫線見下方「畫線」（以前的「摘錄」已經變成黃色的畫線，id 不變）。PDF 選到的字經 `cleanPdfQuote` 把中文的換行與字間空白拿掉；EPUB 的照書上的樣子（`cleanEpubQuote`，一行一段）。

- 提及、被提到、搜尋：摘要 `kind: "book"`（`EbookSummary`，帶 `bookId`）；書的「被提到」包括提到它任何一段畫線的卡片與文章；全域搜尋只比對書名與作者（`SearchResult.books`，不進 `search_docs`、不搜內文）。

- PDF 閱讀器（`web/src/books/PdfReader.tsx`，pdfjs-dist 版本固定）：只有閱讀器與上傳 lazy 載入 pdf.js（`books/pdfjs.ts`），其他頁面不會下載。用 pdf.js 的 `PDFViewer`、`PDFFindController`、`PDFLinkService`；`pdf_viewer.mjs` 從 `globalThis.pdfjsLib` 拿 pdf.js，要先設好再 import（`books/pdf-viewer.ts`）。不給 scripting manager，PDF 裡的 JavaScript 不會跑。cMaps（中文 PDF 沒有它字是空白）、字型、wasm 由 `web/vite-pdfjs-assets.ts` 放進 `/assets/pdfjs-<版本>/`，不用 CDN。網站的 `.page` 樣式會撞到 pdf.js 的 `.page`，`styles.css` 有蓋回去。書檔整個串流下載（不是一段一段 Range）：頁面散在整個檔案的 PDF，一段一段抓會讓第一頁很慢。

- EPUB 閱讀器（`web/src/books/EpubReader.tsx`，foliate-js 1.0.1 版本固定，**它的 API 不穩定**，型別是我們自己寫的 `books/foliate-js.d.ts`，升級要重看並跑 e2e）：只有閱讀器與上傳 lazy 載入。`books/epub-book.ts` 自己開 zip（只收 EPUB；zip.js 不能用 worker，CSP 不准 blob: worker）。一次一章放在同網域的 `blob:` iframe（焦點在書頁時，Ctrl/⌘+F、Ctrl/⌘+K、Escape 與點擊由 iframe 轉給網頁），**書裡的 script 靠網站的 CSP 擋**（foliate-js 的 iframe sandbox 必須允許 script，e2e 用會試著跑 script 的書檢查）。分頁（桌機兩欄、手機一欄），直排的書照書由右往左翻；鍵盤、滾輪、兩側箭頭、手機點左右三分之一或滑動翻頁（滑動時頁面跟著手指，放開後滑到下一頁：renderer 帶 foliate-js 的 `animated`，`turn` 翻頁時先拿掉，所以其他翻頁照舊瞬間，2026-11-10 依開發者的要求；拖過頁寬的 15% 放開就翻，不用像 foliate-js 預設要過一半：`books/epub-swipe.ts` 的 `swipeVelocity` 換掉 renderer 的 `snap` 收到的速度）；foliate-js 翻頁中（和之後 100ms）會丟掉新的翻頁，所以 `turn` 排隊留最後一個。字級（80–200%）與主題（亮、米、暗）在設定頁調（閱讀器沒有 Aa），存在這台裝置的 localStorage（`books/epub-look.ts`，用 `--theme-bg-color` 讓 foliate-js 畫頁面周圍）。書內搜尋用 foliate-js 的 `searchMatcher` 一章一章讀，從目前位置之後的第一個開始。工具列在百分比前顯示頁碼（2026-11-12，開發者的要求，`books/epub-position.ts` 的 `pageLabel`）：「本章 3／12」，foliate-js 排好的這一章有幾個畫面（桌機兩欄算一個；換字級、換螢幕會變），不用 EPUB 內附的紙本頁碼表；不預先排整本，開書不變慢。e2e 在 `epub-reader`。雲端開發環境的中文字型沒有直排的字寬，直排的書在截圖裡字會疊在一起，不是程式的問題。

- 閱讀器的工具列（2026-12-08，開發者的要求：對齊文件頁）：和文章的工具列一樣是 icon 按鈕：最左邊「目錄」（`TreeIcon`），右邊一條線後面是「被提到與畫線」（`SideIcon`）與「在旁邊打開」（`BoardIcon`），⋯ 有「書的資訊…」「複製連結」；書名旁灰字「被 N 個地方提到」／「還沒被提到」，點了打開被提到。目錄是左邊自己一欄（`EbookSide.tsx` 的 `EbookToc`：讀到幾 %、目前這章「讀到這裡」），右欄只有「被提到｜畫線」（`EbookSide`，和文章右欄同一個 `.side-head`），都是圓角卡片；開或關記在這台裝置（`books/book-columns.ts`，`think.book.toc`、`think.book.side`）。右欄與旁邊的白板輪流出現：打開一個就關另一個；打開白板時目錄也收起。手機上目錄從左、右欄從右抽出，同時只開一個。e2e 在 `pdf-reader`、`epub-reader`。

- 點 EPUB 的圖放大檢視（2026-12-15，開發者的要求：書裡的圖排在欄裡常常太小看不清）：書頁裡的圖（`<img>`、SVG 的 `<image>`）游標是放大鏡，點一下用原生的 modal `<dialog>` 蓋滿畫面顯示（`books/PictureZoom.tsx`），盡量放大但不超出畫面、小圖最多放大到原本的三倍，白底（很多圖是透明底），下面是 `<figure>` 的 `<figcaption>`。Esc、點圖外面、✕ 關掉；點圖不翻頁、不切換工具列，是連結的圖照舊打開連結，拖著選字到圖上不算點圖（`books/epub-picture.ts` 的 `pictureAt`）。圖用 foliate-js 給它的 `blob:` 網址，不再讀一次檔案。只做 EPUB：PDF 的圖畫在頁面裡，本來就能縮放整頁。比畫面大的圖可以看原始大小（同一天，開發者的要求）：桌機點圖或右上的「原始大小」切過去，從點的地方開始看，可以捲動、拖曳，再點一下回到符合畫面；手機兩指縮放（最多五倍）、放大後單指移動、捏回去就回到符合畫面，點圖不會關掉（`books/picture-gesture.ts`）。e2e 在 `epub-reader`。

- 手機（`EbookReader.tsx` 的 `BOOK_PHONE`）：PDF 預設符合寬度、雙指縮放、＋／－按鈕；點畫面中間顯示或藏起工具列；目錄、畫線與被提到是抽屜。

- 設計見 [docs/superpowers/specs/2026-10-31-ebook-reader-design.md](../superpowers/specs/2026-10-31-ebook-reader-design.md)。
