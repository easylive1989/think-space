# 提及整個 space：設計

日期：2026-10-27。使用者選擇的方向：沿用 `[[` 提及，讓目標除了元素之外也可以是**整個 space**（方案 A）。畫布上的「space 卡」（方案 B）不在這次範圍內。

## 1. 使用者看到的行為

- 在便利貼或文字卡打 `[[` 並輸入文字，選單除了卡片、圖片、框，也會列出名稱符合的 **space（書）**。space 項目標示「space」，排在元素前面。
- 選了之後，文字裡出現一個提及連結，顯示書名。書改名後連結跟著顯示新名稱（和元素提及一樣）。
- 點擊：打開那個 space，畫布停在預設位置（不放大到任何元素）。提及的是目前這個 space 時不動作。
- space 被刪除：提及顯示「已刪除的內容」。
- 訪客：提及的是隱藏 space 時只看到「私人內容」，看不到書名；和不存在的 space 完全一樣。
- **反向連結**：畫布工具列加一個「被提到」按鈕（沒有選取任何元素時也能用），打開面板列出「提到這個 space 的卡片」，每項顯示卡片開頭文字與所在的書，點擊跳過去。訪客看到隱藏 space 裡的卡片時只顯示「私人內容」。

## 2. 格式：不新增語法

提及仍是 `[[<id>|<顯示文字>]]`，id 換成 space 的 id 即可。

- space id 是 UUID（`randomUUID`，36 字元，符合 `MENTION_RE` 的 `[A-Za-z0-9_-]{1,64}`）；元素 id 是 Excalidraw 的隨機 id。兩者實際上不會撞，所以**由伺服器依 id 判斷目標是元素還是 space**：先找元素，找不到再找 space。
- 好處：`MENTION_RE`、表格裡的 `\|`、TipTap 的 `mentionLink`、Notion 裡的 markdown、CLI 的 `prepareMarkdown` 與 `mentions` 欄位、`extractLinks`、`element_links` 都不用改。從 Notion 重建時，關聯表照樣由文字重算。
- 不採用 `[[space:<id>|…]]`：要改 `MENTION_RE` 與所有解析處，舊版 CLI 會讀不懂，收穫只有「不必查表就知道類型」。

## 3. 資料與 API

### 3.1 摘要型別（`shared/src/links.ts`）

`ElementSummary` 的 `ok` 變體的 `kind` 由 `ElementKind` 擴充為 `ElementKind | "space"`（新型別 `TargetKind`）。space 的摘要：

```ts
{ status: "ok", id: spaceId, spaceId, spaceName: name, kind: "space", label: name }
```

`deleted`、`private` 兩種狀態不變。

### 3.2 `RelationsReader`（`server/src/store/relations.ts`）

- `lookup` / `summarize`：元素查不到時再查 `spaces`（`deleted = 0`）。可見性規則相同：訪客只看得到 `is_public = 1`。
- `redactForViewer`：判斷「可見」時同樣考慮 space。隱藏 space 的提及對訪客改寫成 `[[id|]]`。這一條同時保護了 `GET /spaces/:id/elements` 與搜尋結果片段。
- `searchTargets`：另外查名稱包含 q 的 space（不排除目前 space，但它排在最後），最多 5 筆，放在元素結果前面。只有擁有者能用（路由已有 `requireOwner`）。
- `relations(id)`：id 是 space 時回傳 `undefined`（元素面板不處理 space）。
- 新增 `mentionedBy(spaceId, viewer)`：回傳提到這個 space 的元素摘要（`element_links` 中 `to_id = spaceId AND type = 'mention'`，排除已刪除的元素）。space 本身對該 viewer 不可見時回傳 `undefined`。

### 3.3 路由

- `GET /api/spaces/:id/mentioned-by` → `ElementSummary[]`。space 不存在、已刪除，或訪客看隱藏 space：一律回應與現有 `GET /api/spaces/:id` 對隱藏 space 相同的 404 本體。
- 現有 `/lookup`、`/search` 路徑不變，只是結果可能包含 `kind: "space"`。

### 3.4 搜尋

全域搜尋不變：被提及的書名不會因為提及而進索引（索引存的是 `mentionsAsNames(redact(text))`，和元素提及相同）。

## 4. 前端

- `MentionMenu`：`kind === "space"` 的項目顯示書名與「space」標籤（沿用 `.mention-menu-space` 的位置），選了插入 `{ id: spaceId, label: name }`。空結果文字改為「找不到符合的卡片或 space」。
- `CanvasPage.open`：`summary.kind === "space"` 時，若不是目前 space，先 `flushAll(false)` 再 `navigate(/s/<id>)`；是目前 space 則不動作。元素提及的行為不變。
- 卡片裡的 space 提及顯示為 space 名稱（class `mention-space`，虛線底線，不加書名號）。
- `RelationsPanel` 的「提到誰 / 誰提到它」項目若是 space，點擊同樣走 `open`，顯示「space」標籤。搜尋結果的關聯列也用同一個 `summaryTarget` 決定去處。
- 新元件 `SpaceMentionsPanel`（樣式沿用 `RelationsPanel`，書房風格）：工具列「被提到」按鈕開關。存檔完成後重新抓取（和 `RelationsPanel` 相同的 `refreshKey`）。
- 靜態 HTML（`web/src/cards/markdown.ts`）與 `mention-resolver` 不需改：它們只認 id，摘要的 label 就是書名。

## 5. CLI 與 skills

- `think read` 的 `mentions` 照樣列出 id；`think` 的 lookup 結果多了 `kind: "space"`。
- `docs/cli.md` 與 `skills/` 補一句：提及可以寫 space id，連到space。

## 6. 隱私檢查（必須通過）

`npm run e2e -w web -- privacy` 新增：

1. 公開 space 的卡片提到隱藏 space：訪客從 `/spaces/:id/elements`、`/lookup`、`/search`、元素 `relations` 都拿不到書名；`/lookup` 回 `private`。
2. 訪客 `GET /spaces/<隱藏 id>/mentioned-by` 與 `GET /spaces/<不存在 id>/mentioned-by` 的狀態碼與本體完全相同。
3. 隱藏 space 的卡片提到公開 space：訪客看公開 space 的「被提到」時，那張卡片只顯示「私人內容」，沒有任何文字或書名（與現有元素反向連結的做法一致）。

## 7. 效能

- `lookup` 多一次以主鍵查 `spaces`，只在元素查不到時發生。
- 「被提到」面板只在打開時查詢，不影響開啟 space、平移與打字。perf 情境不需新增項目，但要照跑確認沒退步。

## 8. 拆分（一次一個）

1. 本文件。
2. 伺服器：摘要型別、`lookup`/`redact`/`searchTargets` 支援 space、`mentioned-by` 路由，加單元測試（先寫失敗的測試）。
3. 前端：`[[` 選單列出書、點擊跳到該 space、`RelationsPanel` 顯示書。
4. 「被提到」面板、CLI 文件，以及 privacy / canvas e2e。
