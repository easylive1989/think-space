# Space Group：設計

日期：2026-10-28。需求來自和使用者的兩輪問答。

## 1. 使用者看到的行為

### 書架

- 擁有者一個 group 都沒有時，書架和現在完全一樣（沒有段落標題）。
- 有 group 時，書架分成多段：每個 group 一段，依名稱排序（`Intl.Collator("zh-TW")`），最後一段是「未分組」。
- 每段標題：group 名稱、space 數量、收合按鈕；擁有者另外看到「編輯」「刪除」（和 space 的按鈕一樣的樣式）。「未分組」沒有編輯、刪除。
- 段落裡的 space 排序不變（和現在的書架相同：建立時間新的在前）。
- 收合：點標題的收合按鈕。收合狀態存在這台瀏覽器的 `localStorage`（key `think.shelf.collapsed`，存收合中的 group id 陣列；未分組用 `"ungrouped"`），讀寫都包 try/catch，讀不到就全部展開。
- 擁有者看得到空的 group（才能把 space 拖進去），段落內顯示「拖曳 space 到這裡」。有 group 時「未分組」即使空了也顯示給擁有者。
- 訪客：只看到至少有一個公開 space 的 group；空的段落（含未分組）不顯示。訪客看得到的 group 一個都沒有時，書架不顯示段落標題。

### 新增、編輯、刪除 group

- 右上角「新增 space」旁邊加「新增 group」按鈕，打開只有「名稱」欄位的對話框（樣式和新增 space 相同）。
- 段落標題的「編輯」打開「編輯 group」對話框（目前只有名稱）。
- 「刪除」先 `confirm("刪除 group「X」？裡面的 space 會移到未分組。")`，確定後刪除 group，裡面的 space 變成未分組，不會刪掉 space。

### 把 space 放進 group

- 桌機：把書（封面）拖到另一段（任何位置都算），放開就改 group；拖到「未分組」就移出 group。拖曳中目標段落有醒目框線。拖曳只改 group，不改排序。用 HTML5 drag and drop（觸控裝置本來就不會觸發，手機不支援拖曳）。
- 「編輯 space」對話框加「Group」下拉選單：「無」加上所有 group（依名稱）。不在這裡建立新 group。
- 改 group 不改 space 的「更新於」，也不讓開著的畫布跳出「有新的變更」（不 bump `revision`）。

### 其他

- 搜尋、畫布不受影響。group 名稱不進搜尋。
- 介面上的「書」改成「space」：搜尋提示、搜尋對話框說明、搜尋結果分類標題、新增對話框（「新增 space」「名稱」），404 頁改「回到首頁」。「書架」保留（只出現在給螢幕閱讀器的標題）。

## 2. 資料

### 型別（`shared/src/model.ts`）

```ts
export interface SpaceGroupRecord { id: string; name: string; createdAt: number; updatedAt: number }
// SpaceRecord 加：
groupId?: string; // 沒有 group 時不出現
```

### SQLite（schema v11）

```sql
CREATE TABLE space_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
ALTER TABLE spaces ADD COLUMN group_id TEXT;
```

- 刪除 group 是軟刪除（和 space 一樣），同一個 transaction 把裡面的 space `group_id` 設為 NULL，並把這些 space 放進 outbox。
- outbox 的 `entity_type` 多一種 `"group"`。

### Store

- `listGroups({ includeHidden })`：擁有者回傳全部（未刪除）；訪客只回傳有公開、未刪除 space 的 group。
- `createGroup(name)`、`updateGroup(id, { name })`、`deleteGroup(id)`。
- `updateSpace` 的 patch 加 `groupId?: string | null`。group 不存在（或已刪除）時回傳錯誤（路由回 400）。名稱、公開、封面的**值**都沒變時（編輯對話框會一併送出沒改的欄位）不更新 `updated_at`、不 bump `revision`。
- `listSpaces` 回傳的 `SpaceRecord` 帶 `groupId`。

### API

- `GET /api/groups` → `SpaceGroupRecord[]`（依上面的可見性）。
- `POST /api/groups`（擁有者）`{ name }` → 201。
- `PATCH /api/groups/:id`（擁有者）`{ name }`；不存在回 404。
- `DELETE /api/groups/:id`（擁有者）→ 204；不存在回 404。
- `PATCH /api/spaces/:id` 接受 `groupId: string | null`。

## 3. 隱私

- 訪客的 `GET /api/spaces` 本來就只有公開 space；它們的 `groupId` 指向的 group 一定會出現在訪客的 `GET /api/groups` 裡，不會洩漏其他 group。
- 只裝隱藏 space（或空的）group：名稱、id 都不會出現在訪客的任何回應。
- 寫入路由都要 `requireOwner`，訪客打 `PATCH/DELETE /api/groups/:id` 一律 401（和現有 space 路由相同）。
- e2e privacy 情境加：一個只有隱藏 space 的 group，檢查訪客的 `GET /api/groups` 與所有回應都不含它的名稱與 id。

## 4. Notion

- 新的資料庫「Think Space Groups」：`Name`（title）、`Group ID`、`Created`、`Updated`。
- Spaces 資料庫加 `Group ID`（rich_text）。
- Notion schema 版本升到 4：`ensureNotionSchema` 記錄 `notion.groupsDs`；舊安裝沒有這個 id 時，先在 parent 下依標題找，找不到就建立；舊的 Spaces 資料庫補上 `Group ID`。
- 同步：outbox 的 `"group"` 推到 groups 資料庫（upsert / 刪除時 trash），沿用 `upsertPage`。
- 回滾注意：舊版的同步程式不認得 outbox 裡的 `"group"`，會當成已完成丟掉。部署後若要回滾到沒有 group 的版本，先確認同步佇列已清空（`/api/sync/status` 的 `pending` 為 0）。
- 重建（scope `all`）：階段變成 `groups → spaces → elements`。space 的 `Group ID` 指向不存在的 group 時當作未分組。scope `space` 不碰 group。中斷後續跑相容舊的 `phase`（`spaces`／`elements`）。

## 5. CLI 與文件

- `think spaces` 的輸出加 `groupId`、`group`（名稱）。
- `think groups`：列出 group。
- `think group create <名稱>`、`think group rename <group> <新名稱>`、`think group delete <group>`（`<group>` 是 id 或完整名稱，和 `<space>` 相同規則）。
- `think space group <space> <group>`、`think space group <space> --none`。
- 更新 `docs/cli.md` 與 `skills/think-space/SKILL.md`（group 是書架的事，不是整理單一 space 內容）。

## 6. 效能

- 書架多一個 `GET /api/groups` 請求，和 `GET /api/spaces` 平行發出。
- 分段只是前端 group by，space 數量小，不影響畫布效能指標。

## 7. 測試

- 單元：migration、store（可見性、刪除 group 解除 space、只改 group 不動 `updated_at`）、路由（401、400、404）、Notion mapping、sync worker、rebuild 三階段、web（分段、收合、訪客隱藏空段落、對話框、拖曳）、CLI 指令。
- e2e：新的 `groups` 情境（建立、拖曳、編輯 space 改 group、改名、刪除、重新整理後收合狀態還在）；privacy 情境擴充；perf 照跑。
