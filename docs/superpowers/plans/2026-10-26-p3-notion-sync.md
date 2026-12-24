# P3 Notion 同步 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 P2 寫進 outbox 的變更，依 Notion 速率限制推到兩個 Notion database。失敗自動重試。能從 Notion 完整或單一 space 重建 SQLite（可中斷、可續跑、重建時唯讀）。提供同步狀態 API，以及不會蓋掉未同步變更的「從 Notion 重新同步」。

**Architecture:**
- 新增 `server/src/notion/`，內含：
  - 純函式的資料對應：`rich-text.ts`、`mapping.ts`
  - 一層薄的 `NotionApi` 介面：真實實作包住 `@notionhq/client`，並加上每秒 3 次的 token bucket
  - 測試用的記憶體版 `FakeNotion`
  - 同步程序 `sync-worker.ts`
  - 重建程序 `rebuild.ts`
- SQLite 端新增 `SyncStore`，負責 outbox 認領與確認、Notion page 對照表、meta、套用遠端資料（不寫 outbox）。原有的 `Store` 介面保持不變。
- 每個 space、每個元素都是 Notion database 中的一列，所有資料都放在**屬性**裡：
  - 重建時只要分頁查詢 database，不用逐頁讀內文。1 萬個元素約 100 次請求。
  - 在 Notion 表格裡可以直接看、直接改。
  - 超出 Notion 單次請求上限的極少數元素，改存成 JSON 附件。
  - spec 5.3 允許把純圖形每個 space 打包成一份 JSON，本計畫不採用：打包後每次改一條線都要重寫整包，重建也要另外下載。每個圖形一列，寫入成本是每次變更 1 個請求，且有 outbox 合併。

**Tech Stack:** P2 的技術，再加上 `@notionhq/client@^5.28`（預設 Notion API 版本 `2025-09-03`，使用 data source、`in_trash`、file upload）。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`（第 5.1、5.1.1、5.2、5.3 節）

## Global Constraints

- Notion 是真實來源。SQLite 必須能只靠 Notion 完整重建（spec 5.1）。
- HTTP 請求永遠不等 Notion。只有背景同步程序、重建程序與 resync 路由的 flush 會呼叫 Notion。
- 所有 Notion 呼叫經過同一個 token bucket：平均每秒 3 次、突發 3 次。429 由 SDK 依 `Retry-After` 自動重試（SDK 預設行為，`maxRetries` 設為 5）。
- Notion 限制（[request limits](https://developers.notion.com/reference/request-limits)）：
  - 每個 rich text 物件的 `text.content` ≤ 2000 字元。
  - 每個陣列 ≤ 100 個元素。
  - 每次請求 ≤ 500KB。
- **inline 存放條件**：以下全部成立才存在屬性裡，否則存成附件（`Storage = file`）：
  - `splitRichText(text).length ≤ 100`
  - `splitRichText(dataJson).length ≤ 100`
  - `utf8Bytes(text) + utf8Bytes(dataJson) ≤ 400_000`
- 佇列裡還有未同步的變更時，resync 必須先把佇列推完。推不完就拒絕，絕不覆蓋（spec 5.1）。
- 重建期間系統唯讀：寫入 API 回 `503 {"error":"rebuilding"}`，同步程序暫停。
- `NOTION_TOKEN` 與 `NOTION_PARENT_PAGE_ID` 都沒設定時，同步功能關閉，其餘功能照常。只設一個 → 設定錯誤。
- 重試延遲：第 n 次失敗後等 `min(1000 * 2^(n-1), 300_000)` ms。
- **給 P4 的約定（本計畫建立）：** 便利貼與文字卡的內容以 `ElementRecord.text` 為準。使用者在 Notion 手動改了 Text 欄位，重建後畫面要顯示新內容，因此 P4 不得只從 `data.customData` 讀卡片文字。

## 使用者需先準備（Task 1 需要；其他 task 用 FakeNotion，不需要）

1. 到 https://www.notion.so/profile/integrations 建立一個 internal integration，複製它的 secret。
2. 在 Notion 建立一個頁面（例如「Think Space 資料」），在頁面右上 `•••` → Connections 加入剛建立的 integration。
3. 從該頁面網址取得 page id（網址最後 32 碼）。
4. 在 repo 根目錄 `.env` 加上 `NOTION_TOKEN=...` 與 `NOTION_PARENT_PAGE_ID=...`。

## Notion 資料結構

Database「Think Spaces」（`SPACES_DB_TITLE`）：

| 屬性 | 型別 | 內容 |
|---|---|---|
| Name | title | space 名稱 |
| Space ID | rich_text | `SpaceRecord.id` |
| Public | checkbox | `isPublic` |
| Created | number | `createdAt`（ms） |
| Updated | number | `updatedAt`（ms） |

Database「Think Elements」（`ELEMENTS_DB_TITLE`）：

| 屬性 | 型別 | 內容 |
|---|---|---|
| Name | title | 標籤：`text` 第一個非空行，trim 後取前 100 字；沒有文字時為 `[<kind>]` |
| Element ID | rich_text | `ElementRecord.id` |
| Space ID | rich_text | `spaceId` |
| Kind | select | `sticky` / `markdown` / `image` / `frame` / `shape` |
| Version | number | `version` |
| Updated | number | `updatedAt` |
| Storage | select | `inline` / `file` |
| Text | rich_text | inline：完整 `text`，切成 ≤2000 字的片段；file：`text` 前 2000 字 |
| Text Length | number | `text.length`（UTF-16）。重建時用來偵測截斷 |
| Data | rich_text | inline：`JSON.stringify(data)` 切片；file：空 |
| Data Length | number | `dataJson.length` |
| Content | files | file 時為 `<elementId>.json`，內容 `{"text":…,"data":…}`；inline 時為空 |

刪除 = page 移到垃圾桶（`in_trash: true`）；復原 = `in_trash: false`。查詢預設不含垃圾桶中的 page。

## Review Focus

- 推送途中（Notion 請求進行時）同一元素又被修改 → 推送完成後這筆 outbox 不能被刪掉，下一輪要再推一次最新內容。測試在 Task 6。
- 建立 Notion page 成功但寫入對照表前程式中斷 → 重試時不能建立第二個重複的 page。測試在 Task 6。
- 使用者在 Notion 手動刪掉某個 page → 下次推送時要重新建立，不能一直失敗。測試在 Task 6。
- 重建到一半中斷（程式重啟或 Notion 錯誤）→ 從上次的游標接續，不重複、不遺漏，且中斷期間系統維持唯讀。測試在 Task 7。
- 有未同步變更時按「從 Notion 重新同步」→ 先推送。推不完就回 409，本機資料完全不變。測試在 Task 7 與 Task 8。

---

## File Structure

```
server/src/db/schema.ts              # 改：版本化 migration，新增 v2
server/src/store/store.ts            # 改：OutboxEntry 加 seq
server/src/store/sqlite-store.ts     # 改：enqueue 帶 seq；deleteSpace 連帶刪元素
server/src/store/sync-store.ts       # 新：SyncStore 介面與 SQLite 實作
server/src/notion/rich-text.ts       # 新：splitRichText / joinRichText / utf8Bytes
server/src/notion/mapping.ts         # 新：record ↔ Notion 屬性
server/src/notion/notion-api.ts      # 新：NotionApi 介面、NotionError、真實實作
server/src/notion/rate-limiter.ts    # 新：token bucket
server/src/notion/schema.ts          # 新：ensureNotionSchema
server/src/notion/sync-worker.ts     # 新：createSyncWorker
server/src/notion/rebuild.ts         # 新：createRebuilder
server/src/http/sync-routes.ts       # 新：/api/sync/*
server/src/http/app.ts               # 改：唯讀守衛、掛 sync 路由
server/src/config.ts                 # 改：Notion 設定
server/src/main.ts                   # 改：啟動流程
server/scripts/notion-probe.ts       # 新：真實 Notion 行為驗證
server/test/fakes/fake-notion.ts     # 新：FakeNotion
server/test/*.test.ts
```

---

### Task 1: 真實 Notion 行為驗證腳本

這個 task 先驗證整個設計依賴的三個 Notion 行為，結果決定後續是否需要調整。需要使用者準備好 `.env` 中的 Notion 設定。**若尚未準備，先跳過，做完其他 task 再回來做。**

**Files:**
- Modify: `server/package.json`（新增依賴 `@notionhq/client@^5.28`，新增 script `"notion:probe": "tsx --env-file-if-exists=../.env scripts/notion-probe.ts"`）
- Create: `server/scripts/notion-probe.ts`

- [ ] **Step 1: 安裝依賴**

Run: `npm install @notionhq/client@^5.28 -w server`

- [ ] **Step 2: 撰寫 `notion-probe.ts`**

直接使用 SDK（不經過本專案程式），在 `NOTION_PARENT_PAGE_ID` 下建立暫時 database `Think Probe <timestamp>`（屬性 Name、Text），依序檢查並印出 `PASS`/`FAIL`：

1. 建立 page，`Text` 為 `"認知偏誤🧠".repeat(15000)` 切成 2000 字片段（75 個 rich text 物件）。用 `dataSources.query` 讀回、串接所有 `plain_text`，與原字串完全相同。另外印出讀回的片段數量，確認 query 是否會截斷到 25 個。
2. 用 `fileUploads.create`（`mode: "single_part"`）加 `fileUploads.send` 上傳 1MB 的 JSON，掛到 page 的 files 屬性。重新取得 page 後下載檔案網址，內容 byte 完全相同。
3. `pages.update({ in_trash: true })` 後 query 查不到該 page；`in_trash: false` 後又查得到。

最後把暫時 database 移到垃圾桶。

- [ ] **Step 3: 執行**

Run: `npm run notion:probe -w server`
Expected: 三項都是 `PASS`。

- [ ] **Step 4: 依結果處理**

- 第 1 項讀回片段數 < 75（被截斷）：沒關係，Task 7 的「長度不符 → 呼叫 `getRichTextProperty` 分頁讀取」機制會處理。在 ledger 記錄實際數量。
- 任一項 `FAIL`：停下來回報使用者，附上輸出，不要繼續。

- [ ] **Step 5: Commit**

```bash
git add server/package.json package-lock.json server/scripts/notion-probe.ts
git commit -m "chore(server): notion behaviour probe script"
```

### Task 2: Schema v2 與 Store 調整

**Files:**
- Modify: `server/src/db/schema.ts`, `server/src/store/store.ts`, `server/src/store/sqlite-store.ts`
- Modify: `server/test/db.test.ts`, `server/test/store-spaces.test.ts`, `server/test/store-elements.test.ts`

**Interfaces:**
- Produces:
  - `migrate(db)` 依 `meta.schema_version` 依序套用尚未套用的版本，套用後寫入新版本號。
  - v2 內容：

```sql
ALTER TABLE outbox ADD COLUMN seq INTEGER NOT NULL DEFAULT 1;
ALTER TABLE outbox ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE notion_pages (
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, page_id TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id));
UPDATE meta SET value = '2' WHERE key = 'schema_version';
```

  - `OutboxEntry` 新增 `seq: number`。
  - enqueue 衝突時 `seq = outbox.seq + 1`、`next_attempt_at = 0`，其餘同 P2。
  - `deleteSpace` 在同一個 transaction 內，把該 space 所有未刪除元素軟刪除（`version + 1`），並各寫一筆 outbox。

- [ ] **Step 1: 改測試**

`db.test.ts`：schema version 期望改為 `"2"`；新增一個測試——用 v1 的 SQL 建出舊資料庫並放入一筆 outbox，再呼叫 `migrate` → 版本為 `"2"`、該筆 outbox 的 `seq` 為 1、`notion_pages` 存在。
`store-spaces.test.ts` 與 `store-elements.test.ts`：所有 `listOutbox` 期望物件加上 `seq`。合併測試中三次寫入後 `seq` 為 3。新增測試：

```ts
it("cascades space deletion to its elements", () => {
  store.saveElements("s1", { upserts: [el("e1"), el("e2")], deletes: [] }); t = 2000;
  store.deleteSpace("s1");
  expect(store.listElements("s1")).toEqual([]);
  expect(store.listOutbox(10).filter(o => o.entityType === "element").map(o => [o.entityId, o.seq, o.changedAt]))
    .toEqual([["e1", 2, 2000], ["e2", 2, 2000]]);
});
```

（此測試放在 `store-elements.test.ts`，沿用該檔的 `el` 與 `beforeEach`。）

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL（schema version 為 `"1"`、缺 `seq`、元素未被連帶刪除）

- [ ] **Step 3: 實作**

- [ ] **Step 4: 執行，確認通過**

Run: `npm test && npm run typecheck -w server`
Expected: 全部 PASS

- [ ] **Step 5: Commit** — `feat(server): schema v2 with outbox seq, notion page map and space delete cascade`

### Task 3: SyncStore

**Files:**
- Create: `server/src/store/sync-store.ts`
- Test: `server/test/sync-store.test.ts`

**Interfaces:**
- Consumes: Task 2 的 schema
- Produces:

```ts
export type EntityType = "space" | "element";
export interface SpaceState extends SpaceRecord { deleted: boolean }
export interface ElementState extends ElementRecord { deleted: boolean }

export interface SyncStore {
  /** next_attempt_at <= now, ordered by changed_at ASC */
  claimDue(now: number, limit: number): OutboxEntry[];
  /** deletes the row only if its seq is unchanged; returns whether it was deleted */
  ack(entityType: EntityType, entityId: string, seq: number): boolean;
  /** attempts + 1, last_error, next_attempt_at = now + backoff(attempts after increment) */
  fail(entityType: EntityType, entityId: string, seq: number, error: string, now: number): void;
  countPending(): number;
  countFailing(): number;                       // attempts > 0
  lastError(): string | null;                   // last_error of the most recently failed row

  readSpace(id: string): SpaceState | undefined;      // includes deleted
  readElement(id: string): ElementState | undefined;  // includes deleted

  getPageId(entityType: EntityType, entityId: string): string | undefined;
  setPageId(entityType: EntityType, entityId: string, pageId: string): void;
  clearPageId(entityType: EntityType, entityId: string): void;

  getMeta(key: string): string | undefined;
  setMeta(key: string, value: string | null): void;   // null deletes the key

  /** rebuild helpers: write directly, never touch the outbox */
  applyRemoteSpace(space: SpaceRecord, pageId: string): void;
  applyRemoteElement(el: ElementRecord, pageId: string): void;
  clearAllLocal(): void;              // spaces, elements, notion_pages (outbox must already be empty)
  clearSpaceElements(spaceId: string): void;  // hard-deletes that space's elements and their page map rows
  transaction<T>(fn: () => T): T;
}

export const backoffMs = (attempts: number) => Math.min(1000 * 2 ** (attempts - 1), 300_000);
export function createSqliteSyncStore(db: Database.Database): SyncStore;
```

- [ ] **Step 1: 寫失敗的測試 `server/test/sync-store.test.ts`**

用 `openDb(":memory:")` 搭配 P2 的 `createSqliteStore` 產生資料，再用 `createSqliteSyncStore` 操作同一個 db。測試：

```ts
it("acks only when seq is unchanged", () => {
  store.saveElements("s1", { upserts: [el("e1")], deletes: [] });
  const [entry] = sync.claimDue(9999, 10).filter(e => e.entityId === "e1");
  store.saveElements("s1", { upserts: [el("e1", "newer")], deletes: [] });
  expect(sync.ack("element", "e1", entry!.seq)).toBe(false);
  expect(sync.countPending()).toBeGreaterThan(0);
  expect(sync.ack("element", "e1", entry!.seq + 1)).toBe(true);
});
it("backs off after failures and skips rows that are not due", () => {
  store.saveElements("s1", { upserts: [el("e1")], deletes: [] });
  const e = sync.claimDue(1000, 10).find(x => x.entityId === "e1")!;
  sync.fail("element", "e1", e.seq, "boom", 1000);
  expect(sync.claimDue(1999, 10).some(x => x.entityId === "e1")).toBe(false);
  expect(sync.claimDue(2000, 10).some(x => x.entityId === "e1")).toBe(true);
  expect(sync.countFailing()).toBe(1);
  expect(sync.lastError()).toBe("boom");
});
it("computes capped exponential backoff", () => {
  expect([1, 2, 3, 10, 20].map(backoffMs)).toEqual([1000, 2000, 4000, 300_000, 300_000]);
});
it("reads deleted entities", () => {
  store.saveElements("s1", { upserts: [el("e1")], deletes: [] });
  store.saveElements("s1", { upserts: [], deletes: ["e1"] });
  expect(sync.readElement("e1")).toMatchObject({ id: "e1", deleted: true, version: 2 });
});
it("applies remote records without enqueueing", () => {
  sync.clearAllLocal();
  sync.applyRemoteSpace({ id: "r1", name: "遠端", isPublic: true, createdAt: 5, updatedAt: 6 }, "page-s");
  sync.applyRemoteElement({ id: "x1", spaceId: "r1", kind: "sticky", text: "t", data: { a: 1 }, version: 7, updatedAt: 8 }, "page-e");
  expect(store.listSpaces({ includeHidden: false }).map(s => s.id)).toEqual(["r1"]);
  expect(store.listElements("r1")[0]).toMatchObject({ version: 7, data: { a: 1 } });
  expect(sync.getPageId("element", "x1")).toBe("page-e");
  expect(sync.countPending()).toBe(0);
});
it("stores and deletes meta values", () => {
  sync.setMeta("k", "v"); expect(sync.getMeta("k")).toBe("v");
  sync.setMeta("k", null); expect(sync.getMeta("k")).toBeUndefined();
});
```

（`clearAllLocal` 前，測試先用 `claimDue` + `ack` 清空 outbox。）

- [ ] **Step 2: 執行，確認失敗** — Run: `npm test`；Expected: FAIL，找不到 `../src/store/sync-store`
- [ ] **Step 3: 實作 `createSqliteSyncStore`**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`；Expected: 全部 PASS
- [ ] **Step 5: Commit** — `feat(server): sync store for outbox, page map and remote apply`

### Task 4: Rich text 切片與屬性對應

**Files:**
- Create: `server/src/notion/rich-text.ts`, `server/src/notion/mapping.ts`
- Test: `server/test/notion-mapping.test.ts`

**Interfaces:**
- Produces（`rich-text.ts`）：
  - `RICH_TEXT_MAX = 2000`
  - `splitRichText(s: string, max = RICH_TEXT_MAX): string[]` — 每段 UTF-16 長度 ≤ `max`，不在 surrogate pair 中間切開；空字串回 `[]`。
  - `joinRichText(items: { plain_text: string }[]): string`
  - `utf8Bytes(s: string): number`
- Produces（`mapping.ts`）：

```ts
export const SPACES_DB_TITLE = "Think Spaces";
export const ELEMENTS_DB_TITLE = "Think Elements";
export const SPACE_SCHEMA: Record<string, unknown>;    // Notion data source property schema (見上表)
export const ELEMENT_SCHEMA: Record<string, unknown>;
export type NotionProps = Record<string, unknown>;     // Notion request property values

export function spaceToProps(s: SpaceRecord): NotionProps;
export function propsToSpace(props: Record<string, any>): SpaceRecord;   // props 為 Notion response 格式

export type ElementStorage = { mode: "inline" } | { mode: "file"; fileJson: string };
export function decideStorage(el: ElementRecord): ElementStorage;
/** contentFileUploadId 只在 mode = file 時提供 */
export function elementToProps(el: ElementRecord, storage: ElementStorage, contentFileUploadId?: string): NotionProps;
export function elementLabel(el: Pick<ElementRecord, "kind" | "text">): string;
/** returns the record plus what the caller still has to resolve */
export function propsToElement(props: Record<string, any>): {
  record: Omit<ElementRecord, "text" | "data"> ;
  storage: "inline" | "file";
  text: string; textLength: number;   // inline: joined Text; file: preview
  dataJson: string; dataLength: number;
  contentFileUrl: string | null;
};
```

- [ ] **Step 1: 寫失敗的測試 `server/test/notion-mapping.test.ts`**

Notion response 格式的 helper 放在測試檔內：把 request 屬性轉成 response 格式（rich_text/title 每段變成 `{ type: "text", plain_text, text: { content } }`、select `{ select: { name } }`、files `{ files: [{ type: "file", name, file: { url } }] }`）。測試：

```ts
it("splits on 2000 chars without breaking surrogate pairs", () => {
  const s = "a".repeat(1999) + "🧠" + "b";
  const parts = splitRichText(s);
  expect(parts.map(p => p.length)).toEqual([1999, 3]);
  expect(parts.join("")).toBe(s);
  expect(splitRichText("")).toEqual([]);
  expect(splitRichText("x".repeat(4000)).length).toBe(2);
});
it("round-trips a space", () => {
  const s = { id: "s1", name: "思考的藝術", isPublic: true, createdAt: 1, updatedAt: 2 };
  expect(propsToSpace(toResponse(spaceToProps(s)))).toEqual(s);
});
it("stores typical cards inline and round-trips them", () => {
  const el = { id: "e1", spaceId: "s1", kind: "markdown" as const, text: "# 標題\n內文🧠".repeat(400),
    data: { type: "embeddable", customData: { kind: "markdown" } }, version: 3, updatedAt: 9 };
  expect(decideStorage(el)).toEqual({ mode: "inline" });
  const back = propsToElement(toResponse(elementToProps(el, { mode: "inline" })));
  expect(back.storage).toBe("inline");
  expect(back.text).toBe(el.text);
  expect(back.textLength).toBe(el.text.length);
  expect(JSON.parse(back.dataJson)).toEqual(el.data);
  expect(back.record).toEqual({ id: "e1", spaceId: "s1", kind: "markdown", version: 3, updatedAt: 9 });
});
it("falls back to a file when inline limits are exceeded", () => {
  const big = { id: "e2", spaceId: "s1", kind: "markdown" as const, text: "字".repeat(150_000), data: {}, version: 1, updatedAt: 1 };
  const storage = decideStorage(big);
  expect(storage.mode).toBe("file");
  const props = elementToProps(big, storage, "upload-1");
  const back = propsToElement(toResponse(props, { "upload-1": "https://files/e2.json" }));
  expect(back).toMatchObject({ storage: "file", textLength: 150_000, contentFileUrl: "https://files/e2.json" });
  expect(back.text).toBe("字".repeat(2000));
  expect(JSON.parse((storage as { fileJson: string }).fileJson)).toEqual({ text: big.text, data: {} });
});
it("labels elements", () => {
  expect(elementLabel({ kind: "sticky", text: "\n  第一行重點  \n第二行" })).toBe("第一行重點");
  expect(elementLabel({ kind: "shape", text: "" })).toBe("[shape]");
  expect(elementLabel({ kind: "markdown", text: "x".repeat(300) }).length).toBe(100);
});
```

- [ ] **Step 2: 執行，確認失敗** — Expected: FAIL，找不到模組
- [ ] **Step 3: 實作兩個模組**（`decideStorage` 依 Global Constraints 的 inline 條件）
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): notion property mapping with rich text chunking`

### Task 5: NotionApi、速率限制、FakeNotion 與 schema 建立

**Files:**
- Create: `server/src/notion/notion-api.ts`, `server/src/notion/rate-limiter.ts`, `server/src/notion/schema.ts`
- Create: `server/test/fakes/fake-notion.ts`
- Test: `server/test/notion-schema.test.ts`, `server/test/rate-limiter.test.ts`
- Modify: `server/package.json`（若 Task 1 尚未安裝 `@notionhq/client`，在此安裝）

**Interfaces:**
- Produces（`notion-api.ts`）：

```ts
export interface NotionPage { id: string; inTrash: boolean; properties: Record<string, any> }  // response 格式
export type NotionErrorCode = "object_not_found" | "rate_limited" | "validation_error" | "conflict_error" | "unknown";
export class NotionError extends Error { constructor(public code: NotionErrorCode, message: string) }

export interface NotionApi {
  listChildDatabases(parentPageId: string): Promise<{ title: string; dataSourceId: string }[]>;
  createDatabase(parentPageId: string, title: string, schema: Record<string, unknown>): Promise<{ dataSourceId: string }>;
  query(dataSourceId: string, opts: { filter?: { property: string; equals: string }; cursor?: string | null; pageSize: number }):
    Promise<{ pages: NotionPage[]; nextCursor: string | null }>;
  createPage(dataSourceId: string, properties: Record<string, unknown>): Promise<NotionPage>;
  updatePage(pageId: string, patch: { properties?: Record<string, unknown>; inTrash?: boolean }): Promise<NotionPage>;
  /** full, paginated rich_text property value, used when query results are truncated */
  getRichTextProperty(pageId: string, propertyName: string): Promise<{ plain_text: string }[]>;
  uploadFile(filename: string, contentType: string, body: string): Promise<{ fileUploadId: string }>;
  downloadFile(url: string): Promise<string>;
}
export function createNotionApi(opts: { token: string; limiter: RateLimiter }): NotionApi;
```

  - `filter` 對應 Notion 的 `{ property, rich_text: { equals } }`。
  - SDK 的 `APIResponseError.code` 對應到 `NotionErrorCode`，其他錯誤歸為 `"unknown"`。
  - SDK client 以 `{ auth: token, retry: { maxRetries: 5 } }` 建立。
  - 每個方法呼叫 SDK 前都先 `await limiter.take()`；`downloadFile` 用 `fetch`，不經過 limiter。

- Produces（`rate-limiter.ts`）：`interface RateLimiter { take(): Promise<void> }`、`createTokenBucket(opts: { ratePerSec: number; burst: number; now: () => number; sleep: (ms: number) => Promise<void> }): RateLimiter`、`noLimit: RateLimiter`
- Produces（`schema.ts`）：`ensureNotionSchema(api: NotionApi, sync: SyncStore, parentPageId: string): Promise<{ spacesDs: string; elementsDs: string }>` — 先讀 meta `notion.spacesDs` / `notion.elementsDs`；沒有的話在 parent 底下以標題尋找；仍找不到才建立；結果寫回 meta。
- Produces（`test/fakes/fake-notion.ts`）：`class FakeNotion implements NotionApi`
  - 依 request 屬性產生 response 格式的屬性（轉換規則同 Task 4 的測試 helper）。
  - files 屬性中的 `file_upload` 轉成 `https://fake/<uploadId>`，`downloadFile` 讀回上傳內容。
  - 查詢排除 `inTrash`，依建立順序分頁。
  - 測試控制項：
    - `calls: string[]`（記錄方法名）
    - `failNext(method: keyof NotionApi, err: NotionError, times = 1)`
    - `truncateQueryRichTextAt: number | null`：查詢結果中 rich_text 只回前 N 段
    - `trashPage(pageId)`：模擬使用者在 Notion 手動刪除
    - `allPages(dataSourceId)`：含垃圾桶，給測試檢查用

- [ ] **Step 1: 寫失敗的測試**

`rate-limiter.test.ts`：

```ts
it("allows a burst then spaces calls at the configured rate", async () => {
  let t = 0; const slept: number[] = [];
  const b = createTokenBucket({ ratePerSec: 3, burst: 3, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  for (let i = 0; i < 5; i++) await b.take();
  expect(slept.map(Math.round)).toEqual([333, 333]);
});
```

`notion-schema.test.ts`：

```ts
it("creates both databases once and reuses them", async () => {
  const api = new FakeNotion(); const sync = makeSyncStore();
  const first = await ensureNotionSchema(api, sync, "parent");
  const second = await ensureNotionSchema(api, sync, "parent");
  expect(second).toEqual(first);
  expect(api.calls.filter(c => c === "createDatabase")).toHaveLength(2);
});
it("finds existing databases by title when meta is empty", async () => {
  const api = new FakeNotion();
  const created = await ensureNotionSchema(api, makeSyncStore(), "parent");
  const again = await ensureNotionSchema(api, makeSyncStore(), "parent");
  expect(again).toEqual(created);
  expect(api.calls.filter(c => c === "createDatabase")).toHaveLength(2);
});
```

（`makeSyncStore()` 為測試 helper：`createSqliteSyncStore(openDb(":memory:"))`，放進 `server/test/helpers.ts`。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作 `rate-limiter.ts`、`notion-api.ts`、`schema.ts`、`FakeNotion`**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): notion api adapter, rate limiter, fake and schema bootstrap`

### Task 6: 同步程序

**Files:**
- Create: `server/src/notion/sync-worker.ts`
- Test: `server/test/sync-worker.test.ts`

**Interfaces:**
- Consumes: Task 3 `SyncStore`、Task 4 mapping、Task 5 `NotionApi`
- Produces:

```ts
export interface SyncWorker {
  /** pushes up to `limit` due outbox entries; never throws */
  runOnce(limit: number): Promise<{ pushed: number; failed: number }>;
  /** runs until the outbox is empty, an entry fails, or the deadline passes; true when empty */
  flush(deadlineMs: number): Promise<boolean>;
  lastSuccessAt(): number | null;
}
export function createSyncWorker(deps: {
  sync: SyncStore; api: NotionApi; ds: { spacesDs: string; elementsDs: string }; now: () => number;
}): SyncWorker;
```

- 每筆 entry 的處理：
  - **讀取狀態**：用 `readSpace` / `readElement` 讀目前狀態。實體不存在 → 直接 ack。
  - **已刪除**：有 page id → `updatePage(pageId, { inTrash: true })`；沒有 page id → 不呼叫 Notion。之後 ack。
  - **未刪除且有 page id** → `updatePage(pageId, { properties, inTrash: false })`。
  - **未刪除且沒有 page id**：
    - `attempts > 0` 時，先用 `Space ID` / `Element ID` 查詢。找到就記下 page id 並改用更新，避免建出重複的 page。
    - 否則 `createPage`，並 `setPageId`。
  - **file 模式**：先 `uploadFile("<id>.json", "application/json", fileJson)`，再把 upload id 放進 `Content` 屬性。
  - **`updatePage` 回 `object_not_found`**（使用者在 Notion 刪掉了 page）→ `clearPageId` 後改為建立。
  - **成功** → `ack(type, id, entry.seq)`；**失敗** → `fail(type, id, entry.seq, err.message, now())`。

- [ ] **Step 1: 寫失敗的測試 `server/test/sync-worker.test.ts`**

用同一個 `:memory:` db 建立 `Store` 與 `SyncStore`，搭配 `FakeNotion` 與 `ensureNotionSchema`。每個測試以 `store` 產生變更後呼叫 `worker.runOnce(50)`。測試：

```ts
it("creates pages for new spaces and elements and empties the outbox", async () => {
  store.createSpace("書"); store.saveElements("s1", { upserts: [el("e1", "重點")], deletes: [] });
  expect(await worker.runOnce(50)).toEqual({ pushed: 2, failed: 0 });
  expect(sync.countPending()).toBe(0);
  const [page] = api.allPages(ds.elementsDs);
  expect(propsToElement(page!.properties).text).toBe("重點");
});
it("updates the existing page on later changes instead of creating another", async () => { /* 兩次存檔各 runOnce，allPages 長度為 1，Version 為 2 */ });
it("trashes pages of deleted elements and restores them when re-upserted", async () => { /* delete → inTrash true；再 upsert → inTrash false */ });
it("keeps the entry when the element changed while it was being pushed", async () => {
  store.createSpace("書"); store.saveElements("s1", { upserts: [el("e1", "v1")], deletes: [] });
  await worker.runOnce(50);
  store.saveElements("s1", { upserts: [el("e1", "v2")], deletes: [] });
  api.onBeforeUpdate = () => store.saveElements("s1", { upserts: [el("e1", "v3")], deletes: [] });
  await worker.runOnce(50);
  expect(sync.countPending()).toBe(1);
  api.onBeforeUpdate = null;
  await worker.runOnce(50);
  expect(sync.countPending()).toBe(0);
  expect(propsToElement(api.allPages(ds.elementsDs)[0]!.properties).text).toBe("v3");
});
it("does not create a duplicate page when a create is retried", async () => {
  store.createSpace("書"); store.saveElements("s1", { upserts: [el("e1")], deletes: [] });
  api.failAfterCreate = true;   // page is created in Notion, then the call throws (simulates a crash before setPageId)
  await worker.runOnce(50);
  api.failAfterCreate = false; clock.t += 300_000;
  await worker.runOnce(50);
  expect(api.allPages(ds.elementsDs)).toHaveLength(1);
  expect(sync.countPending()).toBe(0);
});
it("recreates a page that was deleted by hand in Notion", async () => { /* trashPage 後在 fake 中讓 updatePage 回 object_not_found；再存一次 → 建立新 page，pending 為 0 */ });
it("backs off failed entries and reports them", async () => {
  store.createSpace("書");
  api.failNext("createPage", new NotionError("unknown", "network down"));
  expect(await worker.runOnce(50)).toEqual({ pushed: 0, failed: 1 });
  expect(sync.countFailing()).toBe(1);
  expect(await worker.runOnce(50)).toEqual({ pushed: 0, failed: 0 });   // not due yet
  clock.t += 1000;
  expect(await worker.runOnce(50)).toEqual({ pushed: 1, failed: 0 });
});
it("stores oversized elements as a file", async () => { /* text 150k 字 → Content 有檔案、Storage 為 file、downloadFile 內容含完整 text */ });
it("flush returns false when an entry keeps failing", async () => { /* failNext 多次 → flush(5000) 回 false */ });
```

（`onBeforeUpdate`、`failAfterCreate` 是 `FakeNotion` 的測試控制項，在本 task 加入。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作 `createSyncWorker`**（必要時一併擴充 `FakeNotion` 的控制項）
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): notion sync worker with seq-safe acks and retries`

### Task 7: 從 Notion 重建

**Files:**
- Create: `server/src/notion/rebuild.ts`
- Test: `server/test/rebuild.test.ts`

**Interfaces:**
- Consumes: Task 3、4、5、6
- Produces:

```ts
export type RebuildScope = { kind: "all" } | { kind: "space"; spaceId: string };
export class PendingChangesError extends Error { constructor(public pending: number) }
export interface RebuildStatus { scope: RebuildScope; phase: "spaces" | "elements"; applied: number }
export interface Rebuilder {
  /** flushes first; throws PendingChangesError when changes remain; resumes an interrupted run of the same scope */
  run(scope: RebuildScope, opts?: { flushDeadlineMs?: number }): Promise<void>;
  /** continues an interrupted rebuild recorded in meta; no-op when none */
  resume(): Promise<void>;
  status(): RebuildStatus | null;          // from meta; non-null while a rebuild is running or interrupted
  isRebuilding(): boolean;
}
export function createRebuilder(deps: {
  sync: SyncStore; api: NotionApi; worker: SyncWorker; ds: { spacesDs: string; elementsDs: string };
}): Rebuilder;
```

- 狀態存在 meta：
  - `rebuild.scope`：JSON
  - `rebuild.phase`
  - `rebuild.cursor`：Notion cursor，null 表示該 phase 從頭開始
  - `rebuild.applied`：已套用筆數
- **開始新的重建**：在一個 transaction 內寫入 meta，並清空範圍內的本機資料：
  - `all` → `clearAllLocal()`
  - `space` → `clearSpaceElements(spaceId)`
- **分頁套用**：每頁 `pageSize: 100`。每一頁的套用與 cursor、applied 的更新在**同一個 transaction**，中斷後從最後一個完成的頁接續。
- **spaces phase**：`all` 查全部 spaces；`space` 只用 `Space ID` 篩出該 space。逐一 `applyRemoteSpace`。
- **elements phase**：`all` 查全部 elements；`space` 用 `Space ID` 篩選。每筆依 storage 解析：
  - inline：`text.length !== textLength` 時呼叫 `getRichTextProperty(pageId, "Text")` 取完整內容；Data 同理。
  - file：下載 `Content` 檔案，取出 `text` 與 `data`。
  - 解析後 `applyRemoteElement`。所屬 space 在本機不存在的元素跳過（例如 space 已在 Notion 被刪除）。
- **完成**：刪除所有 `rebuild.*` meta。

- [ ] **Step 1: 寫失敗的測試 `server/test/rebuild.test.ts`**

先用 Store + worker 把資料推進 `FakeNotion`：
- 2 個 space（`s1`「書 A」、`s2`「書 B」）
- 共 250 個元素，其中包含：
  - id `big`：`"字".repeat(150_000)`，file 模式
  - id `long`：`"a".repeat(160_000)`，inline，80 段
  - 1 個已刪除元素

再對**新的 `:memory:` db**（`fresh.store` / `fresh.sync`）建立 SyncStore 進行重建。測試：

```ts
it("rebuilds everything from Notion", async () => {
  await rebuilder.run({ kind: "all" });
  expect(fresh.store.listSpaces({ includeHidden: true }).map(s => s.name).sort()).toEqual(["書 A", "書 B"]);
  expect(fresh.store.listElements("s1").length + fresh.store.listElements("s2").length).toBe(249);
  expect(fresh.store.listElements("s1").find(e => e.id === "big")!.text).toBe("字".repeat(150_000));
  expect(fresh.sync.countPending()).toBe(0);
  expect(rebuilder.status()).toBeNull();
});
it("resumes an interrupted rebuild without duplicates or gaps", async () => {
  api.failNext("query", new NotionError("unknown", "boom"), 1, { afterCalls: 2 });  // fail the 3rd query call
  await expect(rebuilder.run({ kind: "all" })).rejects.toThrow("boom");
  expect(rebuilder.isRebuilding()).toBe(true);
  await rebuilder.resume();
  expect(fresh.store.listElements("s1").length + fresh.store.listElements("s2").length).toBe(249);
  expect(rebuilder.isRebuilding()).toBe(false);
});
it("reads full rich text when query results are truncated", async () => {
  api.truncateQueryRichTextAt = 25;
  await rebuilder.run({ kind: "all" });
  expect(fresh.store.listElements("s1").find(e => e.id === "long")!.text).toBe("a".repeat(160_000));
});
it("refuses to rebuild while local changes cannot be pushed", async () => {
  owner.store.saveElements("s1", { upserts: [el("pending")], deletes: [] });
  ownerApi.failNext("createPage", new NotionError("unknown", "down"), 10);
  await expect(ownerRebuilder.run({ kind: "all" }, { flushDeadlineMs: 50 })).rejects.toBeInstanceOf(PendingChangesError);
  expect(owner.store.listElements("s1").some(e => e.id === "pending")).toBe(true);
});
it("rebuilds a single space and leaves other spaces untouched", async () => { /* 在 Notion 改 s1 某元素的 Text，space 範圍重建後 s1 更新、s2 不變 */ });
it("skips elements whose space no longer exists", async () => { /* 在 Notion trash 一個 space，重建後它的元素不出現 */ });
```

（`failNext` 的 `{ afterCalls }` 選項在本 task 加入 `FakeNotion`。最後兩個測試寫出完整斷言：比對元素 text 與數量。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作 `createRebuilder`**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): resumable rebuild from notion`

### Task 8: 同步 API、唯讀守衛、設定與啟動流程

**Files:**
- Create: `server/src/http/sync-routes.ts`
- Modify: `server/src/http/app.ts`, `server/src/config.ts`, `server/src/main.ts`, `.env.example`
- Test: `server/test/http-sync.test.ts`, `server/test/config.test.ts`

**Interfaces:**
- Consumes: Task 6 `SyncWorker`、Task 7 `Rebuilder`
- Produces:
  - `Config` 新增 `notion: { token: string; parentPageId: string } | null`；`loadConfig` 讀 `NOTION_TOKEN`、`NOTION_PARENT_PAGE_ID`。只設一個 → 錯誤訊息包含兩個變數名稱。
  - `AppDeps` 新增 `sync?: { syncStore: SyncStore; worker: SyncWorker; rebuilder: Rebuilder }`（未設定 Notion 時為 undefined）。
  - 唯讀守衛：`rebuilder.isRebuilding()` 為 true 時，`/api/spaces` 底下所有非 GET 請求回 `503 {"error":"rebuilding"}`。
  - API（皆限擁有者，否則 401）：

| Method & path | 成功 | 失敗 |
|---|---|---|
| `GET /api/sync/status` | 200 `{ enabled: boolean, pending, failing, lastError, lastSuccessAt, rebuild: RebuildStatus \| null }`；未設定 Notion 時 `{ enabled: false }` | — |
| `POST /api/sync/resync` body `{ "scope": "all" }` 或 `{ "scope": { "spaceId": "..." } }` | 202 `{ "started": true }`，重建在背景執行 | 503 `sync_disabled`；409 `already_rebuilding`；409 `{ "error": "pending_changes", "pending": n }`（先 `flush(10_000)`，失敗才回）；400 `invalid_body` |

  - `main.ts` 啟動流程（設定了 Notion 時）：
    1. `ensureNotionSchema`。失敗時印出錯誤，同步維持關閉，伺服器照常啟動。
    2. meta 有中斷的重建 → 背景執行 `resume()`；本機沒有任何 space（含已刪除）且 outbox 為空 → 背景執行 `run({ kind: "all" })`。
    3. 每 1000ms 執行 `worker.runOnce(20)`。上一輪未結束不重疊；重建中跳過。

- [ ] **Step 1: 寫失敗的測試**

`config.test.ts` 新增：只設 `NOTION_TOKEN` → `ConfigError` 訊息含 `NOTION_PARENT_PAGE_ID`；兩者都設 → `notion` 有值；都不設 → `notion: null`。
`http-sync.test.ts`（`makeApp` 擴充可選的 sync deps，使用 `FakeNotion`）：

```ts
it("reports status to the owner only", async () => { /* 訪客 401；擁有者看到 pending 數 */ });
it("reports disabled when notion is not configured", async () => { /* { enabled: false }；resync 回 503 sync_disabled */ });
it("refuses resync while changes cannot be pushed", async () => { /* failNext createPage 多次 → 409 pending_changes，pending >= 1 */ });
it("rejects writes with 503 while rebuilding", async () => {
  // 讓重建停在中途（FakeNotion 的 query 回傳一個不會 resolve 的 promise）
  // PUT elements 與 POST spaces → 503 {error:"rebuilding"}；GET /api/spaces → 200
});
it("starts a rebuild and rejects a second one", async () => { /* 第一次 202，進行中第二次 409 already_rebuilding */ });
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作 routes、守衛、config、main 流程；`.env.example` 加上兩個 Notion 變數的說明**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: 手動驗證（需要使用者的 Notion 設定；沒有就跳過並記錄）**

```bash
npm start -w server
```

用 curl 登入、建立 space、存一個元素，約 2 秒後在 Notion 的「Think Elements」看到該列。在 Notion 把 Text 改掉，呼叫 `POST /api/sync/resync {"scope":"all"}`，再讀元素，應為新內容。

- [ ] **Step 6: Commit** — `feat(server): sync status and resync api, read-only guard, startup wiring`
