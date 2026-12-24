# 閃卡（Anki 式間隔複習）：設計

> **已移除（2026-10-29）：** 閃卡功能已經整個拿掉，這份文件只留作紀錄。

日期：2026-10-28。需求來自和使用者的兩輪問答（全部採用建議）。

## 1. 使用者看到的行為

### 閃卡與牌組

- 閃卡屬於一個 space：**一個 space 就是一個牌組**。閃卡只有擁有者看得到、用得到。
- 閃卡有「正面」「背面」，兩面都是 markdown，和文字卡一樣支援提及（`[[id|名稱]]`）、文字變色（`{{red|字}}`）與表格。
- 閃卡內容和畫布上的卡片各自獨立：做成閃卡之後，改原卡不會改到閃卡，反之亦然。
- 正面、背面各最多 20,000 字；正面不能空白。

### 做成閃卡（畫布）

- 擁有者在畫布上只選取一張便利貼或文字卡（含矩形／圓形框卡）時，標題列「關聯」旁多一個「做成閃卡」按鈕。
  - 問答時說的是「右鍵選單」，但 Excalidraw 0.18 不能在右鍵選單加項目，改成和「關聯」一樣放在標題列。
- 按下打開「新增閃卡」對話框：正面空白，背面預填這張卡的文字（便利貼的換行轉成 markdown 換行），兩面都能改。存檔後畫布顯示「已做成閃卡」。
- 閃卡記住來源卡片（`sourceElementId`）。複習與閃卡列表上有「看原卡」，打開 `/s/<space>?focus=<元素>`；原卡已刪除時改成顯示「原卡已刪除」。
- 刪除 space 會一併刪除它的閃卡。刪除原卡不會刪閃卡。

### 閃卡列表（`/s/<space>/cards`）

- 從畫布右上的「閃卡」按鈕（擁有者才有，在「搜尋」旁）進入。
- 顯示：space 名稱、回畫布的連結、今天的「新卡／學習中／待複習」數、「複習這個 space」按鈕、「新增閃卡」按鈕。
- 每張閃卡一列：正面（渲染過的 markdown）、狀態（「新卡」或「N 天後複習」）、「看原卡」、「編輯」。刪除在編輯對話框裡（和 space、group 一樣），先 `confirm`。
- 依建立時間排序，新的在前。

### 複習（`/review`、`/review?space=<id>`）

- 首頁右上角（登出旁）有「複習」連結，標著今天還要複習的張數（0 張時不顯示數字）。只有擁有者看得到。`/review` 複習所有 space；從閃卡列表進入時只複習那個 space。
- 一次一張：先只顯示正面，按「顯示答案」（或空白鍵、Enter）翻面，下方出現四個按鈕「忘記／困難／良好／簡單」（鍵盤 1–4），每個按鈕標出下次出現的時間（「1 分鐘」「10 分鐘」「3 天」「2.5 個月」）。
- 上方顯示三個數字：新卡、學習中、待複習（和 Anki 一樣）。卡片上方標出所屬 space。
- 「復原」（按鈕或 Ctrl/⌘+Z）：退回上一張，排程恢復成評分前，可以重評。只能復原這一輪複習裡最後一次評分。
- 全部複習完顯示「今天的複習完成了」與今天複習了幾張，以及回首頁／回閃卡列表的連結。
- 手機：卡片佔滿寬度，按鈕大、固定在畫面下方；點卡片也能翻面。

### 排程（FSRS）

- 用 `ts-fsrs` 5.4.2（版本固定），預設參數：目標記憶率 0.9、學習步驟 1 分鐘、10 分鐘，重新學習步驟 10 分鐘，最長間隔 100 年，開啟 fuzz（間隔加一點隨機，避免同一天建立的卡永遠擠在同一天）。
- 「一天」以台北時間凌晨 4 點換日（和 Anki 相同；台灣沒有日光節約時間，固定 UTC+8）。
- 每天最多 **20 張新卡**（所有 space 合計），到期的複習卡不設上限。第一版沒有設定頁。
- 今天要複習的卡：
  - 學習中、重新學習中：到期時間 ≤ 現在 + 20 分鐘（Anki 的「提前學習上限」）。
  - 複習中：到期時間在今天結束（下一個凌晨 4 點）之前。
  - 新卡：建立時間舊的先，最多「20 − 今天已開始學的新卡數」張。
- 出現順序：學習中（依到期時間）→ 待複習（依到期時間）→ 新卡。評分後若下次到期在 20 分鐘內，這張卡會在這一輪稍後再出現。
- 排程由**伺服器**計算（以伺服器時間為準）；按鈕上的時間由瀏覽器用同一套程式預估。

### 不做（這一版）

- 克漏字、圖片閃卡、匯入匯出、統計圖表、設定頁、`think` CLI（下一個 PR）。
- 閃卡內容不進全域搜尋，閃卡裡的提及不算進「被提到」與關聯面板。

## 2. 資料

### 型別（`shared/src/flashcards.ts`）

```ts
type FlashcardState = "new" | "learning" | "review" | "relearning";
interface FlashcardSchedule {
  state: FlashcardState; due: number; stability: number; difficulty: number;
  scheduledDays: number; learningSteps: number; reps: number; lapses: number; lastReview: number | null;
}
interface FlashcardRecord {
  id: string; spaceId: string; front: string; back: string;
  sourceElementId?: string; schedule: FlashcardSchedule;
  version: number; createdAt: number; updatedAt: number;
}
```

另有 `newSchedule(now)`、`nextSchedule(schedule, rating, now)`、`previewDue(schedule, now)`、`formatInterval(ms)`、`studyDayStart(now)`，畫面與伺服器共用。

### SQLite（schema v12）

```sql
CREATE TABLE flashcards (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL,
  source_element_id TEXT, schedule TEXT NOT NULL, state TEXT NOT NULL, due INTEGER NOT NULL,
  version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX flashcards_by_space ON flashcards(space_id) WHERE deleted = 0;
CREATE INDEX flashcards_by_due ON flashcards(due) WHERE deleted = 0;
CREATE TABLE flashcard_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL, rating INTEGER NOT NULL,
  reviewed_at INTEGER NOT NULL, was_new INTEGER NOT NULL, before TEXT NOT NULL,
  version_after INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX flashcard_reviews_at ON flashcard_reviews(reviewed_at);
```

- `state`、`due` 從 `schedule` 複製出來，給查詢用。
- 每次寫入（新增、編輯、評分、復原、刪除）`version + 1`，並放進 outbox（`entity_type = "flashcard"`）。
- `flashcard_reviews` 只在 SQLite：用來算「今天開始學的新卡數」、今天複習了幾張，以及復原。從 Notion 重建時保留（卡片 id 不變）。

### 版本檢查

- 編輯、評分、刪除都帶 `base`（根據哪個版本改的）。對不上回 `409 { error: "conflict", card }`，什麼都不寫。畫面提示「這張閃卡在其他地方改過了」並換成最新版本。
- 復原帶 `reviewId`：只有它是這張卡最後一次（未復原的）評分，而且卡片之後沒再被改過（`version === version_after`）才會成功，否則 409。

## 3. API（全部只限擁有者，訪客一律 401，不分卡片存在與否）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/flashcards?spaceId=` | 一個 space 的閃卡（含 `sourceMissing`） |
| POST | `/api/flashcards` | `{ spaceId, front, back, sourceElementId? }` → 201 |
| PATCH | `/api/flashcards/:id` | `{ front, back, base }` |
| DELETE | `/api/flashcards/:id?base=` | 204 |
| POST | `/api/flashcards/:id/review` | `{ rating: 1–4, base }` → `{ card, reviewId }` |
| POST | `/api/flashcards/:id/undo` | `{ reviewId }` → 復原後的卡 |
| GET | `/api/flashcards/queue?spaceId=` | 今天要複習的卡（依出現順序）、`counts`、`reviewedToday` |
| GET | `/api/flashcards/summary` | 首頁按鈕用的 `counts` |

- space 不存在或已刪除：建立回 400；列表、佇列回空。
- 重建中（`readOnlyWhileRebuilding`）不接受寫入。

## 4. Notion 同步

- 新資料庫「Think Flashcards」：`Name`（標題：正面第一行，最多 100 字）、`Card ID`、`Space ID`、`Source ID`、`Front`、`Front Length`、`Back`、`Back Length`、`Schedule`（JSON）、`State`（select）、`Due`、`Version`、`Created`、`Updated`。
- 閃卡內容與排程狀態都在 Notion，SQLite 遺失時能完整重建排程；只有評分紀錄（統計、復原）不在。
- sync worker：`flashcard` 實體和其他實體一樣 upsert，刪除則移到 Notion 垃圾桶。
- 重建（全部）：groups → spaces → elements → **flashcards**。space 不存在或已刪除的閃卡略過；讀不懂的列記到「略過」清單。重建單一 space 不動閃卡。
- 文字被 Notion 查詢截斷時（長度對不上）再單獨讀那個屬性，和元素相同。

## 5. 效能與隱私

- 首頁只多一個輕量的 `summary` 請求（擁有者才發）。閃卡列表與複習頁另外打包（lazy），不拖慢首頁與畫布。
- 畫布只多一個按鈕；選取變化時不發請求。
- 隱私：閃卡 API 全部需要擁有者身分；訪客打任何閃卡 API 都是同一個 401，不會透露隱藏 space 有沒有閃卡。privacy e2e 加上這項檢查。
