# 畫線（highlight）：設計

日期：2026-10-31。需求來自 Paul：閱讀文章或電子書時畫線，畫線的那段文字變成一張卡片，可以放進 space、可以被搜尋；在 space 裡也能手動新增畫線（讀紙本書時把書上的字打進來）。以下決定都經過兩輪問答確認。

## 1. 與使用者確認過的決定

1. 畫線卡只有**引文＋出處**，不做「我的筆記」。
2. 同一段畫線可以放進多個 space，是**連動的副本**（和共用卡片一樣：改顏色，每個 space 的卡一起變）。
3. 書和文章裡畫過的地方**一直標著顏色**。沒有筆記功能。
4. 四種顏色：黃（預設）、綠、藍、粉紅。
5. 在 space 裡可以：
   - 搜尋已經存在的畫線（看書、看文章時畫的），直接放進這個 space。
   - 手動新增畫線：把紙本書上的字打進來，出處可選書庫的書、閱讀區的文章（可加頁碼或位置），或自己打字，或不寫。
6. 「送到 space」改成：建立一段畫線，再把它放進 space。以前送出去的便利貼保持原樣。已經有的「摘錄」全部變成黃色的畫線。
7. 全域搜尋多一區「畫線」；`[[` 可以提到畫線。
8. 刪除：
   - 在閱讀器刪掉畫線，所有 space 裡的那張卡一起刪，刪之前先說會影響幾個 space。
   - 在 space 裡刪掉卡片，只拿走這個 space 的那張，畫線本身還在。
9. 這一版不做 think CLI 的畫線指令。CLI 只要不壞：列得出畫線卡，但不能改它。
10. 手動新增的畫線，不會在書或文章裡標出來（沒有位置可標）。
11. 手動新增的畫線可以改引文和出處；在閱讀器畫的只能改顏色（引文要和書上的字一樣）。
12. 刪掉書或文章時，它的畫線和 space 裡的卡都留著，出處顯示「已刪除」。
13. 文章改過、找不到畫線的那段字時：卡片留著，閱讀器右欄的「畫線」標出「原文已改」。

## 2. 使用者看到的行為

### 閱讀器（文章、PDF、EPUB 都一樣）

**畫線：**
- 選取文字後出現一排小工具：四個顏色圓點、「送到 space」。
- 點顏色圓點：用那個顏色建立畫線，馬上標出來，選取消失。
- 點「送到 space」：打開現有的「送到 space」對話框（多一排顏色，預設黃）。送出時建立畫線並放進選的 space。
  - 同一段字送到第二個 space，用的是同一段畫線，不會變成兩段。
- 引文最多 2000 字（`QUOTE_MAX`），超過的部分截掉，和現在一樣。

**點已經畫好的地方：** 出現小選單，內容如下：
- 四個顏色，目前的那個打勾。
- 「送到 space」。
- 「刪除」。這段畫線在 space 裡有卡時先確認：「這段畫線在 2 個 space 裡（讀書會、專案 A），刪除後那些卡也會一起刪掉。」

**右欄（手機是抽屜）多一個「畫線 N」分頁：**
- 依在書或文章裡的順序列出每一段：顏色、引文開頭、位置（`p.12` 或章名），以及放在哪些 space。
- 點了跳到那裡，並閃一下。
- 手動新增的畫線排在最後，標「手動」，點了不會跳。
- 文章裡找不到的，標「原文已改」，點了不會跳。

**從提及打開（`?at=<畫線 id>`）：** 跳到那段畫線並閃一下，然後用 `replaceState` 拿掉 `?at=`。和現在的摘錄一樣：只是看一下的話不記進度。

### space

**畫線卡：**
- 長得像引用區塊：左邊一條畫線顏色的粗線，底色是很淡的同色，裡面是引文。
- 最下面一行「— 出處」：
  - 出處是書或文章：顯示成提及，點了打開書或文章並跳到那段畫線。手動新增的沒有位置，就只打開書或文章。
  - 自己打字的出處：顯示成一般文字。
  - 沒寫出處：沒有這行。
  - 書或文章刪掉了：顯示「— 已刪除」（灰色）。
- 不能直接在卡片上打字編輯（沒有 TipTap），雙擊不會進入編輯。
- 位置、大小、旋轉、上下層順序每個 space 各自決定。卡片太小放不下時，和文字卡一樣可以在卡片裡捲動。

**工具列「畫線」按鈕**（擁有者才有，放在「從其他 space 放一張卡進來」旁邊）會打開「畫線」對話框，裡面有兩個分頁：
- **找畫線：**
  - 搜尋框，空白時列出最近的 50 段。搜引文、出處、書名、文章標題。
  - 每一筆顯示顏色、引文開頭、出處和在幾個 space。按鈕是「放進來」，已經在這個 space 時顯示「已在此 space」。
  - 放進來的卡放在畫面正中央、被選取，對話框關掉。
  - 每一筆有 ⋯ 選單：手動的有「編輯」和「刪除」，閱讀器畫的只有「刪除」。刪除前一樣說會影響幾個 space。
- **新增：**
  - 引文（必填）。
  - 出處：書庫的書或閱讀區的文章（用搜尋挑，選了之後可填頁碼或位置），或自己輸入，或沒有。
  - 顏色。
  - 按「建立並放進來」。

**選取一張畫線卡時**，卡片設定面板有：
- 四個顏色：改的是這段畫線，所有 space 一起變。
- 「編輯畫線」：只有手動的才有，打開和「新增」一樣的表單，帶入目前的內容。
- 「打開出處」：出處是書或文章時才有。

**其他：**
- 共用標記「共 N 個 space」照常出現；面板裡沒有「解除共用」（畫線卡不能變成獨立的卡）。
- 刪除鍵：只拿走這個 space 的那張。
- 複製貼上、Ctrl+D、Alt 拖曳複製出來的是一般的**便利貼**（文字照抄，包括出處那一行），不是畫線卡。這和共用卡片「複製貼上產生獨立副本」的規則一樣；要放同一段畫線，只能用「放進來」。
- 別的 space 或閱讀器改了顏色、改了引文，開著的畫布在下一次檢查（10 秒）時自動換上新內容，和共用卡片一樣。

### 搜尋與提及

- **全域搜尋的「畫線」區**（擁有者才有）：每段一筆，顯示引文片段（標出搜到的字）、出處和在哪些 space。
  - 點了：有位置的打開書或文章到那一段；手動的有出處就打開出處；都沒有就打開它所在的 space（目前 space 有它就用這裡的）。
  - 在 space 裡搜尋時，每一筆多一個「加到這個 space」。
  - 卡片區不再列出畫線卡，避免同一段出現兩次。
- **`[[` 候選**列出畫線，顯示引文開頭與出處。提及寫成 `[[畫線 id|顯示文字]]`，顯示文字見第 4 節的 `highlightLabel`。
- **書的「被提到」**照現在的規則：提到它任何一段畫線的卡片與文章都算，畫線卡本身也提到它的畫線，所以會列出放了畫線卡的 space。**文章的「被提到」**也改成這樣算。

## 3. 資料模型

### SQLite（schema v17）

```sql
CREATE TABLE highlights (
  id TEXT PRIMARY KEY,
  quote TEXT NOT NULL,
  color TEXT,                 -- NULL 是黃色
  doc_kind TEXT,              -- 'book'、'article'；NULL 是沒有連到書或文章
  doc_id TEXT,
  locator TEXT,               -- JSON，HighlightLocator；NULL 是手動新增的
  location_label TEXT,        -- 「p.12」、章名、手動填的位置；NULL 是沒有
  source TEXT,                -- 手動新增時自己打的出處（和 doc 二選一）
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX highlights_by_doc ON highlights(doc_id) WHERE deleted = 0 AND doc_id IS NOT NULL;
CREATE INDEX highlights_recent ON highlights(created_at) WHERE deleted = 0;
INSERT INTO highlights (id, quote, color, doc_kind, doc_id, locator, location_label, source, version, created_at, updated_at, deleted)
  SELECT id, quote, NULL, doc_kind, doc_id, locator, NULLIF(location_label, ''), NULL, 1, created_at, created_at, deleted FROM passages;
UPDATE outbox SET entity_type = 'highlight' WHERE entity_type = 'passage';
UPDATE notion_pages SET entity_type = 'highlight' WHERE entity_type = 'passage';
```

- 用新表，不在 `passages` 上加欄位：`passages` 的 `doc_id`、`locator` 是 NOT NULL，手動新增的畫線沒有這些值；SQLite 不能改欄位的 NOT NULL。
- 摘錄的 id 不變，所以以前便利貼裡的 `[[摘錄 id|…]]` 照樣打得開。
- `passages` 表保留不動、沒有人讀寫（和 v12 的閃卡表一樣）。原因：部署失敗回滾到舊版時，舊程式還讀得到它。
- migration 也替每段畫線寫一筆 `search_docs`（見第 6 節）。

### 共用型別（`shared/src/model.ts`）

```ts
export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/** where a highlight is in what it came from: a book's place (as before), or a spot in an article's text */
export type HighlightLocator = BookLocator | ArticleLocator;
/**
 * an article's text as it reads, whitespace taken out: where the quote starts, and the text just before and after it
 * (up to 32 characters each), so the quote is found again after edits elsewhere in the article
 */
export interface ArticleLocator { kind: "article"; start: number; prefix: string; suffix: string }

export interface HighlightRecord {
  id: string;
  quote: string;
  color: HighlightColor;
  /** the book or article it is from; absent for a source typed by hand, or none */
  doc?: { kind: "book" | "article"; id: string };
  /** made in a reader: where it is; absent when it was typed in by hand */
  locator?: HighlightLocator;
  /** "p.12", a chapter, or what was typed; "" when none */
  where: string;
  /** typed by hand when there is no doc ("原子習慣 p.32") */
  source?: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}
```

- **規則（`domain/highlight.ts`）：**
  - 有 `locator` 一定有 `doc`，種類要對得上：PDF 的書用 `pdf`，EPUB 的書用 `epub`，文章用 `article`。
  - `source` 和 `doc` 不能同時有。
  - 引文去掉頭尾空白後不能是空的，最多 2000 字。
  - `where`、`source` 最多 200 字。
- **「手動」**就是沒有 `locator`。手動的可以改 `quote`、`doc`、`where`、`source`、`color`；閱讀器畫的只能改 `color`，改其他的回 400 `locked`。
- `PassageRecord`、`BookSummary` 裡關於摘錄的部分拿掉，改用 `HighlightRecord`、`HighlightSummary`。

### 畫線卡（元素）

- `ElementKind` 加 `"quote"`（畫線卡），`CardKind` 也加 `"quote"`。不叫 `highlight`：提及摘要的 `kind: "highlight"` 是畫線本身，畫線卡被箭頭連到時的摘要是 `SpaceTargetSummary`（`kind: "quote"`），兩個名字不同，型別才分得開。
- 卡片本身和其他卡一樣是 `embeddable`，link 是 `thinkspace://card/<元素 id>`。
- `customData` 是 `{ kind: "quote", color?: "green" | "blue" | "pink", sourced?: true }`（`quoteCardContent`）：
  - 沒有 `color` 是黃色。
  - `sourced` 表示文字最後有出處那一行。
- 同一段畫線的所有副本 `elements.card_id` 都是**畫線 id**。這樣能直接沿用共用卡片已有的東西：
  - 搜尋與提及以卡片為單位合併。
  - `placements`、「共 N 個 space」標記、`sharedCardsSeenBy`。
  - `card_revision` 與 `remote-cards.ts` 的自動更新。
  - `elements_by_card` 索引。
  - 訪客拿不到 `cardId`（`elementSeenBy`）。
- **文字（`ElementRecord.text`）**用 `quoteCardContent(h, label)` 產生：引文；有出處時再加 `\n\n— ` 和出處。
  - 出處是書或文章：寫成提及 `[[畫線 id|顯示文字]]`。提到的是畫線本身，所以點了跳到那段，書的「被提到」也算得到它。
  - 自己打的出處：照打的字，裡面的 `[[`、`{{` 會跳脫。
  - 沒有出處：只有引文。
  - 引文裡的 `[[`、`{{` 也會跳脫（和現在的 `buildQuoteCard` 一樣）。
  - 這是為了讓 Notion、提及連結（`element_links`）、`elementLabel` 照現有的方式運作；畫面上的卡片依 `customData.sourced` 把最後一段當出處畫。
- **建立卡片：** `buildHighlightCard(h, label, { existing, center? })`（`shared/src/elements.ts`，內容由 `quoteCardContent` 產生）。寬 280，高度依字數算（和 `buildQuoteCard` 同一套，最高 640）。有 `center` 就放在那裡，否則放在現有元素右邊、和最上面對齊。

## 4. 規則（domain）

### 畫線（`domain/highlight.ts`，純函式）
- `createHighlight(input, now, newId)`：檢查上面的規則，建立 version 1 的畫線。
- `editHighlight(h, change, base, now)`：
  - `base` 對不上回 409 `conflict`。
  - 閱讀器畫的只准改顏色。
  - 有改到東西才 version +1、`updatedAt` 才更新。
- `highlightLabel(h, doc)`：提及與卡片出處顯示的字。
  - 書：`passageLabel(書名, where)`，例如「快思慢想 p.12」「深度工作 · 第三章」。
  - 文章：有 where 時是「標題 · where」，沒有就是標題。
  - 自己打的出處：照原文。
  - 都沒有：引文的前 24 個字加「…」。
  - 書或文章已刪除：「已刪除」。

### 畫線卡的寫入（`domain/highlight-card.ts`）

`planHighlightCards(plan, stored, highlights)` 在 `CanvasService.save` 裡，於 `planSave` 之後執行：
- 每個 kind 是 `quote` 的 upsert，**內容一律以畫線為準**：`text`、`customData`（`kind`、`color`、`sourced`）用畫線現在的值蓋過去，畫布送來的只採用位置、大小、角度、z-order、框、群組這些各自的東西。所以不管畫布送什麼，都改不了畫線的內容。
- 以下情況當成衝突，不寫：
  - 伺服器上沒有這個元素，或它不是某段畫線的副本（沒有 `card_id`）。畫線卡只能經由「放進 space」產生；複製貼上產生的在畫布端已經變成便利貼（第 7 節），這是防禦。
  - 畫線已經刪除。
- 元素從畫線卡改成別的 kind，或反過來，也是衝突。
- 畫線卡不在 `SHAREABLE_KINDS` 裡，所以 `planCopyUpdates` 不會處理它，「解除共用」也不接受它（404 `card_not_found`）。

### 改畫線（`HighlightService.edit`）

在同一個 transaction 裡：
- 存畫線。
- 用 `quoteCardContent` 重寫每一個副本（包括已刪除的，擋住舊的 undo）：版本 +1，搜尋索引、提及連結、outbox 一起更新。
- 被改到的 space 都 bump `card_revision`。

### 刪畫線（`HighlightService.remove`）

在同一個 transaction 裡：
- 畫線標成刪除。
- 每個活著的副本也刪除（版本 +1、進 outbox），所在的 space bump `revision`。開著那些 space 的分頁會提示重新整理。
- 回傳每個被拿掉的副本 `{ spaceId, elementId, revision }`。目前畫布用它把自己的那張拿掉，並告訴 revision-watch 這是自己的寫入。

### 放進 space（`HighlightService.place`）

- 畫線要存在，否則 404 `highlight_not_found`。
- 這個 space 已經有活著的副本：409 `already_in_space`。
- 用 `buildHighlightCard` 建立元素：`card_id` 設成畫線 id，版本 1，放在最上層；bump 這個 space 的 `revision`。
- 回傳 `{ element, revision }`，和 `POST /api/spaces/<id>/cards` 一樣。

### 刪書或文章、改書名或標題

- 畫線不動。
- 改書名或文章標題時，在同一個 transaction 重寫那本書或那篇文章的畫線的搜尋索引（第 6 節）。
- 卡片文字裡的提及顯示文字是快照，畫面上照現有規則用 `lookup` 拿到的新名字。

## 5. HTTP

全部是 `requireOwner`，訪客一律同一個 401。`/api/passages*` 與 `POST /api/books/:id/passages` 拿掉，改用下面這些。

| 方法與路徑 | 說明 |
|---|---|
| `GET /api/highlights?doc=<書或文章 id>` | 那本書或那篇文章的全部畫線（`HighlightItem[]`），閱讀器標色與右欄用 |
| `GET /api/highlights?q=<字>` | 搜尋畫線（引文、出處、where、書名或標題），最多 50 筆；`q` 空白時是最近建立的 50 筆。space 的「找畫線」用 |
| `GET /api/highlights/<id>` | 一段畫線（`HighlightItem`）；不存在或已刪除回 404 |
| `POST /api/highlights` | 建立，body：`{ quote, color?, doc?, locator?, where?, source? }`；`doc` 指的書或文章不存在回 404 `doc_not_found` |
| `PATCH /api/highlights/<id>` | `{ base, color?, quote?, doc?, where?, source? }`；版本不對回 409 `conflict`（帶目前的畫線），閱讀器畫的改顏色以外回 400 `locked` |
| `DELETE /api/highlights/<id>` | 回 `{ removed: { spaceId, elementId, revision }[] }` |
| `POST /api/spaces/<id>/highlights` | `{ highlightId, center? }`，回 `{ element, revision }` |

`HighlightItem` 是 `{ highlight: HighlightRecord; label: string; doc?: { kind; id; title; format?; deleted? }; placements: CardPlacement[] }`。

重建 Notion 資料時，寫入照現有規則擋下（503）。

## 6. 提及、搜尋與隱私

**提及摘要：**

```ts
export interface HighlightSummary {
  status: "ok"; id: string; kind: "highlight"; label: string; color: HighlightColor;
  /** an excerpt of the quote, for menus and search */
  quote: string;
  /** what it is from, when that is a live book or article; `at` when it has a place there */
  doc?: { kind: "book"; id: string; format: BookFormat; at: boolean } | { kind: "article"; id: string; at: boolean };
  /** its cards in spaces, the first one made first */
  placements: CardPlacement[];
}
```

- `ElementSummary` 加上 `HighlightSummary`。`TargetKind` 加 `"highlight"`（`ElementKind` 已經有 `"quote"`）。
- `relations.ts` 的 `target` 查找順序：元素 → 刪除的副本 → space → 文章 → 書 → **畫線**。舊摘錄的 id 在這一步找到。
- 摘要只給擁有者；訪客查任何畫線 id 都和不存在的 id 一樣回 `private`。
- 開啟位置由 `highlightTarget(s, currentSpaceId)` 決定，依序：
  - `doc.at` 為真：`/books/<id>?at=<畫線 id>` 或 `/read/<id>?at=<畫線 id>`。
  - 有 `doc`：打開那本書或那篇文章。
  - 有 `placements`：打開目前 space 的那張，沒有就打開第一張。
  - 都沒有：不能點。
- `mention-view.ts` 新增 `mention-highlight` 樣式。

**搜尋：**
- **索引：** 畫線寫進 `search_docs`，`element_id` 是畫線 id，內容是「引文＋出處顯示文字＋where」。建立、改、刪畫線時一起更新；改書名或標題時重寫那本書或那篇文章的畫線。畫線卡元素不進索引（`element-index.ts` 跳過 kind `quote`）。
- **`SearchResult.highlights: HighlightHit[]`**（`{ highlight: HighlightSummary; snippet }`）：只替擁有者查，用和文章一樣的 FTS 或 instr 查詢，join `highlights`。
- **`[[` 候選**（`searchTargets`）：書之後列畫線，元素裡不列畫線卡。

**隱私：**
- 訪客打 `/api/highlights*` 與 `POST /api/spaces/<id>/highlights`，一律同一個 401。
- 訪客打開公開 space 時，畫線卡會照現有的 `redactMentions` 處理：
  - 出處是書或文章的，提及被改成 `[[畫線 id|]]`，畫面上那一行不顯示。訪客看不到書名、文章標題，也看不到 `私人內容`。
  - 引文、顏色、自己打的出處都是卡片的內容，看得到。
  - `cardId` 拿不到，`sharedCards` 是 `{}`。
- 訪客看到的畫線 id 和不存在的 id 回應相同（`lookup` 為 `private`）。
- 搜尋本來就只有擁有者能用，「畫線」區也只替擁有者查。

## 7. 前端

### 共用（`web/src/highlights/`）
- `highlight-colors.ts`：四種顏色的 CSS 變數，名稱是畫線的顏色名，值寫在 `styles.css`，亮色與暗色主題各一組。
- `HighlightMenu.tsx`：顏色、送到 space、刪除。閱讀器選取時與點畫線時共用，選取時沒有「刪除」。
- `HighlightList.tsx`：右欄的「畫線」分頁。
- `paint.ts`：用 CSS Custom Highlight API（`CSS.highlights` 與 `::highlight()`）畫。
  - 每種顏色一個 `Highlight`（`think-hl-yellow` 等），再加一個 `think-hl-focus` 用來閃一下。
  - 不改書或文章的 DOM，也不會打斷選取。
  - 瀏覽器不支援時就不畫，右欄照常列出。
- `hit.ts`：點擊時用 `caretPositionFromPoint`（Safari 用 `caretRangeFromPoint`）找到點到的那段畫線。

### 文章（`ArticleView`）
- **建立：** 選取時算出 `ArticleLocator`。依據是渲染後的文字（`textContent` 去掉空白）：起點，以及前後各 32 字。
- **找回位置：** 每次渲染後在去掉空白的文字裡找引文（引文也去掉空白）。
  - 有好幾處符合時，選前後文最像的那處；一樣像就選最接近 `start` 的。
  - 找不到就是「原文已改」。
  - 去掉空白後的位置再對回 DOM 的 text node，產生 `Range`。
- 編輯模式（TipTap）不畫。
- `?at=` 捲到那裡並閃一下。

### PDF（`PdfReader`）
- 每頁的文字層畫好時（`textlayerrendered`），在那一頁的文字（span 的字串接起來、去掉空白）裡找那頁畫線的引文（`cleanPdfQuote` 處理後再去掉空白），對回 span 的 text node 後畫出來。
- 引文跨頁時，這一頁找開頭那一段（一直到頁尾），下一頁找剩下的。
- 縮放會重畫文字層，所以重新畫。
- 現在的摘錄標記（`markQueries`，用 pdf.js 的 find）改成「捲到那裡並閃一下」，不再用 find。

### EPUB（`EpubReader`）
- 用 foliate-js 的 `addAnnotation({ value: cfi })`。在 `draw-annotation` 用 `Overlayer.highlight` 加上那段畫線的顏色畫，`show-annotation`（點到）打開選單。
- 每一章載入時（`create-overlay`）補上那一章的畫線。
- 改顏色就先 `deleteAnnotation` 再 `addAnnotation`。
- 現在的摘錄標記改成閃一下。

### space（`CanvasPage`）
- `CardView` 加上 `quote` 的畫法（靜態 HTML，用便利貼的渲染處理提及）。
- `element-mapping.ts`：`cardData` 認得 `highlight`，`toInput` 原樣送回（伺服器會蓋過內容）。
- **複製出來的變成便利貼：** 場景裡出現新的畫線卡時（id 不是伺服器給的副本，也就是不在已知的畫線卡集合裡），就地改成便利貼：
  - `customData.kind` 改成 `sticky`。
  - 底色照畫線顏色挑一個便利貼顏色。
  - 文字不變。
- **`HighlightDialog.tsx`：** 「找畫線」與「新增」兩個分頁（第 2 節）。
- **`CardSettings` 加畫線卡的設定：**
  - 顏色：先把這張卡沒存的變更存好，再 `PATCH`，然後馬上拉一次 `?shared=1` 換上新內容，不用等 10 秒。
  - 編輯（手動的才有）、打開出處。
- 「共用卡片」面板不顯示「解除共用」。

### 搜尋
- `SearchResults.tsx` 加「畫線」區，有「加到這個 space」。
- `[[` 選單顯示畫線（顏色點、引文開頭、出處）。

### 送到 space（`SendToSpaceDialog`）
改成：
1. 沒有畫線就先建立，同一個對話框只建一次。
2. 用 `POST /api/spaces/<id>/highlights` 放進去。

不再自己組 `buildQuoteCard`。

## 8. Notion

- 沿用現有的「Think Passages」資料庫和 `notion.passagesDs`，不改名、不搬資料。原本的頁面照樣是那段畫線。
- 新增屬性：
  - `Color`（select：yellow、green、blue、pink）
  - `Source`（文字）
  - `Version`（數字）
  - `Updated`（日期）
- `Doc Kind` 加上 `article` 選項；沒有連到書或文章時是空白。`Locator` 可以是空白。
- 「Think Elements」的 `Kind` 加 `quote` 選項。
- `SCHEMA_VERSION` 改成 10，`upgrade` 補上這些屬性。
- 同步：建立時新增頁面；改了更新屬性；刪除移到垃圾桶（和其他資料一樣）。
- 重建順序：groups → folders → feeds → spaces → articles → books → **highlights** → elements。
  - 舊頁面沒有 `Color` 是黃色，沒有 `Version` 是 1。
  - 元素頁面的 `Card ID` 還原畫線卡的 `card_id`。
  - 重建完重寫畫線的搜尋索引。

## 9. 效能

- 打開 space：畫線卡和便利貼一樣只畫靜態 HTML；開畫布不多查畫線表（內容就在元素的 `text`、`customData` 裡）。500 元素 1 秒內不受影響。
- 存檔：只有批次裡有畫線卡時，才多查一次畫線表（`WHERE id IN (…)`）。
- 閱讀器：
  - 畫線清單在打開書或文章時拿一次，和書檔一起並行抓，不擋第一頁。
  - PDF 每頁只處理那一頁的畫線。
  - 畫線不改 DOM，捲動與翻頁的效能不變。
  - 書庫、首頁、畫布、訪客頁面不因為畫線多下載 pdf.js 或 foliate-js：畫線卡的程式碼不 import 閱讀器。
- `perf` e2e 的 500 元素 space 加上 20 張畫線卡；PDF 的情境加上 30 段畫線，量第一頁和捲動。

## 10. 測試

- **domain 單元測試：**
  - 建立的各種規則。
  - 改：只能改顏色、`locked`、版本衝突、沒改到不升版本。
  - `highlightLabel`。
  - `planHighlightCards`：內容被蓋回畫線的、不認識的畫線卡回衝突、畫線已刪除回衝突。
- **service 與 HTTP 測試：**
  - 改顏色後每個副本的文字、版本、`card_revision`。
  - 刪除帶走所有副本，`revision` 有 bump。
  - `already_in_space`。
  - 訪客每個路徑都是同一個 401。
  - 舊摘錄 migration 後還在：id 一樣、黃色、找得到。
  - 搜尋與 `[[` 候選。
  - 改書名後的索引。
- **web 單元測試：**
  - 文章的 locator 與找回位置：前後文、重複的字、改過的文章。
  - PDF 每頁文字對回 text node（含跨 span、跨頁）。
  - 複製出來的變成便利貼。
  - 卡片的畫法：有出處、沒出處、訪客看到的。
- **e2e：**
  - 新的 `highlights` 情境：
    - 文章：畫線、改顏色、送到兩個 space、刪除。
    - PDF：畫線、重新整理後還在、從 space 點出處跳回來。
    - EPUB：畫線、翻頁再回來還在。
    - space：手動新增、找畫線放進來、複製貼上變便利貼、改顏色另一個 space 也變。
    - 搜尋「畫線」區。
  - `book-passages`、`epub-passages` 改成畫線的版本。
  - `privacy`：API 都是 401；公開 space 裡的畫線卡看不到書名；`lookup` 是 `private`。
  - `perf`：見第 9 節。

## 11. 風險

- **CSS Custom Highlight API：** Chrome 105、Safari 17.2、Firefox 140 起支援。舊瀏覽器只是看不到顏色，功能照常。
- **foliate-js 的 annotation API 不穩定：** 型別寫在 `foliate-js.d.ts`，e2e 會檢查翻頁、換章後畫線還在。
- **PDF 文字層的字和選取時的字不完全一樣**（換行、字間空白）：比對前兩邊都去掉空白。找不到的話右欄照樣列出，點了跳到那一頁。
- **文章大改**之後同一段字可能出現好幾次：靠前後文挑，挑錯的機會不大，而且只影響標色的位置。
