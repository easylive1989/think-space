# 卡片分頁（卡片牆）

2026-11-01，Paul：「能不能有一個統一的地方看到所有卡片？」討論後的決定：

- 卡片＝便利貼（含矩形／圓形框卡、純文字）、嵌入、畫線卡；文字卡已拿掉（Task 1），圖片、框、Excalidraw 原生圖形不算。
- 卡片牆：每張照它在畫布上的樣子畫（顏色、引文樣式）。
- 用途：回顧最近寫的、找出「沒放進任何 space 的畫線」（便利貼與嵌入一定在某個 space 裡，所有副本都刪掉就不見了）。
- 只能看；點了跳到那個 space 的那張卡去編輯。
- 導覽列加一個「卡片」分頁。

## 畫面：`/cards`

- 導覽列（桌機 ribbon、手機分頁列）在 Space 之後加「卡片」：收件匣、閱讀、書庫、Space、卡片、搜尋。`areas.ts` 加 area `cards`。
- 上方篩選：類型（全部、便利貼、嵌入、畫線卡、未放進 space 的畫線）與 space（下拉選單，「所有 space」或一個 space）。篩選寫在網址（`/cards?kind=sticky&space=<id>`），重新整理、上一頁都留著。
- 卡片牆：CSS grid（`auto-fill, minmax(220px, 1fr)`），依「最後修改」新到舊、由左到右排。每張卡最多 240px 高，超出的淡出。
  - 便利貼：底色（框卡用 `fill`；純文字沒有底色就用淺灰），`renderSticky` 畫出文字、變色、提及（提及用存下的名稱，不另外查）。
  - 畫線卡：`renderQuoteCard`，畫線的顏色。
  - 嵌入：標題、網域；YouTube 顯示縮圖（`loading="lazy"`）。
  - 未放進 space 的畫線：引文＋出處名稱，畫線的顏色，標「沒有放進 space」。
  - 每張卡下方：在哪些 space（共用卡片列出每一個）、「N 分鐘前」。
- 點卡片：開到 `/s/<space>?focus=<元素 id>`（共用卡片開最近改過的那個副本；底下的 space 名稱各自可點）。未放進 space 的畫線開書或文章的那一段（`highlightTarget`）。
- 捲到底自動載入下一頁（IntersectionObserver），也有「載入更多」按鈕。
- 沒有卡片時顯示「還沒有卡片」；篩選後沒有時顯示「沒有符合的卡片」。
- 頁面 lazy 載入（和閱讀區、書庫一樣），首頁與畫布不下載它。

## API：`GET /api/cards`

只有擁有者（`requireOwner`，訪客一律同一個 401）。參數：

- `kind`：`all`（預設）、`sticky`、`embed`、`quote`、`unplaced`。
- `space`：只列有副本在這個 space 的卡（`unplaced` 時忽略、畫線不列）。
- `before`：上一頁回傳的 `next`（游標）。
- `limit`：1–100，預設 60。

回傳 `{ cards: WallCard[], next: string | null }`：

```ts
type WallCard =
  | { kind: "sticky" | "embed" | "quote"; id: string /* card_id 或元素 id */; text: string; look: 卡片外觀; editedAt: number;
      placements: { id: string; spaceId: string; spaceName: string }[] /* 最近改過的在前 */ }
  | { kind: "highlight"; id: string; editedAt: number; summary: HighlightSummary };
```

- 卡片以 `COALESCE(card_id, id)` 合併成一張；只算沒刪除的元素、在沒刪除的 space 裡。`editedAt` 是各副本 `updated_at` 的最大值；內容取最近改過的副本（各副本內容本來就一樣）。
- 沒有文字的便利貼不列（空白的卡沒有東西可看）。
- 未放進 space 的畫線：`highlights` 沒刪除、而且沒有任何沒刪除的畫線卡在沒刪除的 space 裡；`editedAt` 是畫線的 `updated_at`；`summary` 由 `relations.lookup` 產生（出處名稱、開哪裡）。
- `all` 時兩種用一個 `UNION ALL` 排序、分頁，所以游標一致。游標是 `<editedAt>:<id>`，排序 `editedAt DESC, id DESC`。
- 卡片外觀 `look` 只帶畫出來需要的：`backgroundColor`、`customData`（`kind`、`shape`、`fill`、`fontSize`、`color`、`sourced`、`title`、`textAlign`、`verticalAlign`）、`link`（只有嵌入）。不帶整個 Excalidraw 資料。
- 查詢放在 `server/src/infrastructure/sqlite/card-wall.ts`（跨表的讀取留在 SQL，像搜尋），`http/card-routes.ts` 只解析參數。

## 效能

- 一頁 60 張；查詢一次 GROUP BY（幾千個元素幾毫秒），再一次拿這頁的副本。單元測試：1 萬個元素 100ms 內。
- 非編輯的靜態 HTML，不掛 TipTap、不載 Excalidraw。

## 隱私

- 訪客 `GET /api/cards` 是 401，和 `/api/spaces` 一樣；`privacy` e2e 的「owner-only」清單加上它。
- 訪客的畫布沒有導覽列，看不到「卡片」。

## 測試

- server：`test/card-wall.test.ts`（合併共用卡、排除刪除的元素與 space、排除框、圖片、原生圖形與空白便利貼、種類與 space 篩選、未放進 space 的畫線、游標分頁不重複不漏、效能）、`http-cards.test.ts`（401、參數錯誤 400）。
- web：`cards-page.test.tsx`（畫出各種卡、篩選改網址、點了開到 space、載入更多）、`areas` 與導覽列順序。
- e2e：`cards` 情境（建 space、便利貼、共用卡、畫線，打開卡片頁看到、點了開到畫布那張卡）；`privacy` 加 `/api/cards`。
