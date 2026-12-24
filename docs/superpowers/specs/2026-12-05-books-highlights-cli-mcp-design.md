# 讓 CLI 與 Claude connector 能讀書、畫線、把畫線放上白板（設計）

2026-12-05，Paul 的要求（backlog 的「書庫沒有 CLI」「畫線沒有 CLI 指令」）：讓 Claude 能讀書庫裡的書、建畫線、把畫線放上白板，
例如讀完一本書的重點、劃下來，再整理成心智圖。

## 1. 現在有什麼、少什麼

- 已經有：MCP 的 `list_books`（書的資訊與電子書檔）、`list_highlights`（引文、顏色、出處、在哪些白板）、`search`、`lookup`；
  REST 的 `/api/listed-books`、`/api/books`、`/api/highlights`（擁有者用）。
- 少的：
  1. **讀不到書的內容**。伺服器只存電子書檔，從來不解析（CLAUDE.md：「吃 CPU、可能是惡意檔案」），書的文字只在瀏覽器的 pdf.js、foliate-js 裡。
  2. **不能建畫線**。而且就算用 `POST /api/highlights` 建，沒有 `locator` 的是「手動的畫線」，不會畫在書或文章上。
  3. **不能把畫線放上白板**。畫線卡只有伺服器的 `HighlightService.place` 會建，直接寫入，不經過提議；`add_to_space` 沒有畫線。
  4. CLI 沒有任何書與畫線的指令。

## 2. 決定

### 2.1 伺服器讀書的文字（改掉「伺服器不解析書」）

要讓 connector 讀書，只能在伺服器讀（Claude 沒有瀏覽器）。照存網址的做法隔離：

- 只在擁有者自己（session、API token、connector）要讀那本書時才讀，訪客碰不到。
- 在 `parse-worker.ts` 的 worker thread 裡跑（共用 `PARSER_SLOTS`，deadline 60 秒），伺服器主執行緒不會卡住。
- PDF：伺服器用和網頁同一個版本的 pdfjs-dist（6.4.299）的 legacy build，只呼叫 `getTextContent`：`isEvalSupported: false`
  （CVE-2024-4367 那類字型 JS 的洞要它才開）、`disableFontFace`、不給 scripting，cMaps 從 `node_modules` 讀（中文 PDF 要它）。
  一頁一段，換行與中文字間空白照 `cleanPdfQuote` 的規則處理，所以和閱讀器選到的字一樣。
- EPUB：自己讀 zip（`node:zlib` 的 `inflateRawSync`，單檔解開後最多 20 MB、全部最多 100 MB，擋 zip bomb），
  `container.xml` → OPF 的 spine 與 manifest，目錄用 EPUB 3 的 nav 或 EPUB 2 的 NCX。每一章用 linkedom 解析，
  先照 `epub-sanitize.ts` 拿掉 script、base、refresh（和閱讀器看到的 DOM 一樣，畫線的 CFI 才對得上），再取文字（段落之間換行）。
- 讀出來的文字存成快取 `FILES_DIR/books/<id>.text.json`（電子書檔不會變，sha256 一樣就一樣）：之後讀同一本只讀這個檔。
  快取不備份到 R2、不算進匯出（隨時可以重做），算進帳號用量（很小）。
- 讀不了的（加密的 PDF、壞掉的 zip、掃描的 PDF 沒有文字層、超過時間）回清楚的錯誤：`book_unreadable`、`no_text`。

### 2.2 讀書的介面

- 位置怎麼說：PDF 是**頁**（第幾頁，從 1 開始，和閱讀器的「p.12」一樣），EPUB 是**章**（spine 的第幾個，從 1 開始，帶目錄上的章名）。
- `read_book`（MCP，只讀）／`think book read`／`GET /api/books/<電子書 id>/text`：
  - `book`：書的資訊 id、電子書 id 或完整書名（和 `read_space` 找白板一樣，同名的請改用 id）。
  - 沒有 `from`：回書名、作者、格式、總頁數或章數、目錄（標題與頁／章），以及開頭的內容。
  - `from`：從第幾頁／章開始，`max` 最多幾個字（預設 20,000，最多 60,000），回 `parts: [{ page | chapter, title?, text }]` 與 `next`（下一次從哪裡讀，讀完了沒有）。
  - `find`：在整本書裡找字（空白不算），回 `matches: [{ page | chapter, title?, snippet }]`，最多 50 筆。
- `list_books` 多帶電子書的 `pages`／`chapters`（讀過才知道，沒讀過不帶）。
- 書的資訊沒有電子書檔（紙本）的：拒絕並說「這本書沒有電子書檔，只能手動畫線（source）」。

### 2.3 建畫線：照原文定位，畫得出來

`add_highlights`（MCP，寫入）／`think highlight add`／`POST /api/highlights` 多一個 `locate: true`：

- 一次最多 50 條，**全部一起寫入，有一條不行就都不寫**（和 `add_to_space` 一樣）。
- 每條是 `{ quote, color?, book | article, near? }` 或 `{ quote, color?, source }`（紙本書，手打出處，例如「原子習慣 p.32」）。
- 給書或文章時，伺服器在它的文字（空白不算）裡找 `quote`：
  - 找不到：拒絕，說「在《書名》裡找不到這段字，請照 read_book 讀到的原文」。**AI 不能捏造引文**。
  - 找到好幾個：用 `near`（第幾頁／章）挑那裡的，沒給就用第一個。
  - 找到了就做出和閱讀器畫的一樣的 `locator`，所以畫線會畫在書或文章上，之後只能改顏色（和閱讀器畫的一樣）：
    - PDF：`{ kind: "pdf", page, offset }`，offset 是這段在那頁的位置（0–1），`where` 是「p.12」。跨頁的照閱讀器的規則找。
    - EPUB：用 foliate-js 的 `epubcfi.js`（同一個套件、同一個版本）在伺服器的 DOM 上做出 CFI（`fromElements` 拿 spine、`fromRange`），`where` 是章名。
    - 文章：`{ kind: "article", start, prefix, suffix }`，用 `markdownAsText`（和畫面上的字一樣，已有測試）去掉空白後的位置；閱讀頁照舊用 `anchorQuote` 找回。
  - 收件匣的文章不能畫線（和網頁一樣），拒絕並請先 `keep_article`。
- 建畫線是**新增**，不改書或文章的內容，所以和新筆記一樣直接建立，不經過提議。
- 不給改、刪畫線的工具（改既有的東西要提議，畫線沒有提議的機制；刪除一律沒有）。要改就請 Paul 到卡片頁。

### 2.4 畫線放上白板：經過提議

在既有的白板上加東西一律是提議，畫線卡也一樣：

- `add_to_space` 的 item 多 `{ type: "highlight", highlight: <畫線 id>, x?, y? }`；`think apply` 的 `{"op":"add","type":"highlight",…}` 與新的 `think highlight place <畫線> --space <白板>`（預設提議，`--yes` 直接寫）。
- 做法：`SpaceDraft.addHighlight` 用 `buildHighlightCard` 做出畫線卡，`customData` 多帶 `highlight: <畫線 id>`。
  `planQuoteCards` 現在一律拒絕伺服器沒建過的畫線卡；改成**新的畫線卡帶著一條還在的畫線、這個白板還沒有它**時收下（內容照舊換成畫線的），
  存檔時把 `card_id` 設成畫線 id。所以 AI 生成的提議、預覽（`ProposalPreview`）、套用、逐個拒絕、「復原這次」都照舊。
- 一個白板只放一張：已經有的、同一批放兩次的拒絕（`already_in_space`）。
- 心智圖、流程圖等不收畫線卡（`wrong_board_kind`）：工具的說明改成「在節點的字裡寫 `[[畫線 id|短的引文]]`」，點了打開書的那一頁。

### 2.5 給 AI 的說明

- connector 的 server instructions、各工具的描述、`skills/think-space*`、`docs/cli.md`：先 `read_book` 讀、用 `add_highlights` 照原文劃下來、
  再用心智圖（節點裡提及畫線）或自由白板（`add_to_space` 的 highlight）整理；白板的寫入是提議，要告訴 Paul 去同意。

### 2.6 隱私與權限

- `GET /api/books/<id>/text` 對訪客、別的帳號一律同一個 401（不管書在不在）；只讀的 API token 與只讀的 connector 讀得到。
- `add_highlights`、`think highlight add`：只讀的 connector 被拒絕、什麼都不建；只讀 token 打 `POST` 一律 403（`app.ts` 已有）。
- 書的文字不進搜尋（搜尋照舊只比對書名與作者）、不進匯出。

## 3. Task

1. **讀書**：文字的擷取與快取、`GET /api/books/<id>/text`、`read_book`、`list_books` 的頁數、`think books`、`think book read`。
2. **建畫線**：PDF、EPUB、文章的定位、`locate`、`add_highlights`、`think highlights`、`think highlight add`。
3. **畫線放上白板**：`planQuoteCards` 收新的畫線卡、`SpaceDraft.addHighlight`、`add_to_space` 的 highlight、`think apply`、`think highlight place`、說明與 skills。

## 4. 預計新增的 e2e 案例

`connector`：
1. `read_book` 讀 PDF：目錄與頁數、`from: 2` 讀到第 2 頁的字、`find` 找到在第幾頁。
2. `read_book` 讀 EPUB：章名、`from: 2` 讀到第 2 章的字。
3. `read_book` 對沒有電子書檔的書、不存在的書：拒絕。
4. `add_highlights` 在 PDF 劃一句：打開閱讀器那一頁畫著黃色、右欄「畫線」列出、點了到那頁。
5. `add_highlights` 在 EPUB 劃一句：閱讀器畫出來（annotation）、右欄列出。
6. `add_highlights` 在文件的文章劃一句：閱讀頁畫出來，文章的版本不變（不是提議）。
7. 引文不在書裡：拒絕、一條都沒建（同一批的另一條也沒有）；收件匣的文章：拒絕；紙本書用 `source`：手動的畫線。
8. 只讀的連線：`read_book` 可以，`add_highlights` 被拒絕、什麼都沒建。
9. `add_to_space` 放畫線：變成提議，打開白板看到預覽的畫線卡，套用後白板上是那張畫線卡（文字是畫線的）；同一條再放一次被拒絕；放到心智圖被拒絕並指到提及。
10. 心智圖的節點寫 `[[畫線 id|…]]`：套用後點那個提及打開書的那一頁。

`cli`：
11. `think books`、`think book read <書名> --from 2`、`--find`。
12. `think highlights --book <書>`、`think highlight add --book <書> "<引文>"` 建出來畫在書上；找不到的 exit 不是 0、什麼都沒建。
13. `think highlight place`：預設提議（JSON 帶 `proposed`），`--yes` 直接放好，`think read` 看得到畫線卡。

`privacy`：
14. 訪客打 `GET /api/books/<id>/text`（存在與不存在）同一個 401；別的帳號的 token 401；只讀 token 讀得到文字、`POST /api/highlights` 403。

## 5. 已知限制（寫進 backlog）

- 掃描的 PDF（沒有文字層）讀不到字；PDF 的文字順序在多欄排版時可能和閱讀器不同。
- 不是合格 XML 的 EPUB 章節，伺服器（linkedom）與瀏覽器解析出的 DOM 可能不同，CFI 會畫不出來（右欄照樣列出，和 PDF 找不到時一樣）。
- 刪掉的電子書，文字快取留在磁碟上，和書檔一樣不讓出空間。
