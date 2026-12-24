# P5 提及與關聯 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 spec 3.3 與 3.4 中「元素層級的關聯」：
- 在便利貼與文字卡中打 `[[` 跳出選單，可以跨 space 選擇要提及的卡片、圖片或框。
- 提及顯示目標**目前**的名稱，點擊後跳到目標所在的 space 並放大到目標。
- 目標被刪除時顯示「已刪除的內容」；訪客看到指向隱藏 space 的提及只顯示「私人內容」，任何 API 都拿不到它的名稱。
- 每個元素都能打開關聯面板，列出「提到誰 / 誰提到它 / 箭頭連到誰」。

**Architecture:**
- **後端：**
  - 新增 `element_links` 表，在每次存檔、刪除、從 Notion 重建時維護：提及從 `text` 解析，箭頭從 `data.startBinding` / `data.endBinding` 解析。
  - 新增唯讀模組 `relations.ts`，負責查詢摘要、搜尋提及目標、查詢關聯，並在同一處套用可見性規則（擁有者、訪客、已刪除）。
  - 新增三個 API。訪客讀元素時，伺服器會把指向不可見目標的提及標籤清空。
- **前端：**
  - `mention-resolver`：分批查詢提及目標的摘要並快取，讓卡片顯示最新名稱與狀態。
  - `[[` 選單：文字卡用 TipTap 的 `@tiptap/suggestion`（已在 scratchpad 驗證 `char: "[["` 可用），便利貼用 textarea 的游標偵測，兩者共用同一個選單元件。
  - 提及跳轉：跨 space 時用 `/s/:id?focus=<元素 id>`。
  - 關聯面板。

**Tech Stack:** P2–P4 的技術，前端加上 `@tiptap/suggestion@3.32`。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`（第 3.3、3.4、7 節）

## Global Constraints

- **提及格式**：`[[<id>|<顯示文字>]]`，id 符合 `^[A-Za-z0-9_-]{1,64}$`（與 P4 的 `MentionLink` 相同）。文字中儲存的顯示文字只是快照，畫面一律以目標**目前**的標籤為準。
- **標籤規則**（`elementLabel`，從 `server/src/notion/mapping.ts` 移到 `shared`）：`text` 第一個非空行，trim 後取前 100 個字元；沒有文字時為 `[<kind>]`。框的 `text` 是名稱，圖片的 `text` 是標題（P4 對應規則）。
- **可提及的目標**：`sticky`、`markdown`、`image`、`frame`。`shape` 不出現在選單中。
- **可見性**（spec 3.3、第 7 節反目標「隱私外洩」）：
  - 擁有者看得到一切。
  - 訪客只看得到 `is_public = 1` 且未刪除的 space 裡的元素。其他一律回 `{ status: "private", id }`，不帶任何名稱、space 名稱或內容。
  - 元素不存在、已刪除，或所屬 space 已刪除 → `{ status: "deleted", id }`。擁有者看到「已刪除」不算洩漏，訪客對不可見的目標一律只看到「私人」。
  - **訪客**透過 `GET /api/spaces/:id/elements` 讀到的 `text` 中，指向不可見目標的提及改寫成 `[[<id>|]]`。`data` 不含卡片文字（P4），不需處理。
- **關聯的語意**：
  - 「提到誰」：此元素 `text` 中的提及，依出現順序、去重。
  - 「誰提到它」：未刪除且 `text` 提及此元素的元素。
  - 「箭頭連到誰」：未刪除的箭頭中，一端綁在此元素上，另一端綁定的元素；去重，不含自己。
- **效能**：
  - 摘要查詢每個請求最多 200 個 id，前端以 50ms 合併同一時間的查詢。
  - 沒有提及的卡片不得因為提及資料載入而重新渲染（spec 第 4 節；P1 的 memo 原則）。
- 介面文字繁體中文：「已刪除的內容」、「私人內容」、「提到誰」、「誰提到它」、「箭頭連到誰」、「關聯」、「找不到符合的卡片」。

## Review Focus

- 公開 space 的卡片提及隱藏 space 的卡片 → 訪客在畫面、`/api/spaces/:id/elements`、`/api/elements/lookup`、`/api/elements/:id/relations` 的回應**原始字串**中都找不到那張隱藏卡片的名稱與所屬 space 名稱。測試在 Task 4 與 Task 8。
- 目標卡片改名後重新整理 → 提及顯示新名稱，存回的文字不必改變。測試在 Task 5 與 Task 8。
- 刪除目標 → 提及顯示「已刪除的內容」；用 ⌘Z 還原並存檔後 → 恢復顯示名稱。測試在 Task 3 與 Task 8。
- 從 Notion 重建後（P3）→ 關聯面板內容與重建前相同。測試在 Task 2。
- 在 `[[` 選單中按 Escape 或點選單外 → 選單關閉，已輸入的 `[[查詢` 文字保留，卡片不會退出編輯。測試在 Task 6。

---

## File Structure

```
shared/src/links.ts                 # MENTION_RE、extractLinks、elementLabel、ElementSummary
shared/src/index.ts                 # 改：export links
server/src/notion/mapping.ts        # 改：elementLabel 改從 shared 匯入
server/src/db/schema.ts             # 改：migration 支援函式；v4 element_links + 回填
server/src/store/links-writer.ts    # 新：writeLinks(db, record) / clearLinks(db, id)
server/src/store/sqlite-store.ts    # 改：存檔、刪除時維護 links
server/src/store/sync-store.ts      # 改：applyRemoteElement、clearAllLocal、clearSpaceElements 維護 links
server/src/store/relations.ts       # 新：createRelationsReader(db)
server/src/http/relation-routes.ts  # 新：/api/elements/*
server/src/http/element-routes.ts   # 改：訪客讀取時改寫提及
server/src/http/app.ts              # 改：掛上路由、AppDeps 加 relations
web/src/api/client.ts               # 改：lookup、searchMentionTargets、relations
web/src/cards/mention-resolver.ts   # 新
web/src/cards/markdown.ts           # 改：渲染時套用解析結果
web/src/cards/CardView.tsx          # 改：訂閱提及摘要
web/src/cards/MentionMenu.tsx       # 新：共用選單
web/src/cards/mention-suggest.ts    # 新：TipTap [[ 擴充
web/src/cards/mention-query.ts      # 新：textarea 的 [[ 偵測
web/src/cards/StickyEditor.tsx      # 改：接上選單
web/src/cards/MarkdownEditor.tsx    # 改：接上選單
web/src/canvas/RelationsPanel.tsx   # 新
web/src/canvas/CanvasToolbar.tsx    # 改：「關聯」按鈕
web/src/pages/CanvasPage.tsx        # 改：跳轉、?focus=、面板
web/e2e/scenarios/mentions.ts       # 新
```

---

### Task 1: 共用的關聯解析與標籤

**Files:**
- Create: `shared/src/links.ts`
- Modify: `shared/src/index.ts`, `server/src/notion/mapping.ts`（刪除原本的 `elementLabel`，改為 `export { elementLabel } from "@think/shared"`，讓既有 import 不受影響）
- Test: `server/test/links.test.ts`

**Interfaces:**
- Produces（`shared/src/links.ts`）：

```ts
export const MENTION_RE: RegExp;   // /\[\[([A-Za-z0-9_-]{1,64})\|([^\]]*)\]\]/g
export type LinkType = "mention" | "arrow";
export interface Link { to: string; type: LinkType }
/** mentions from text (in order, deduplicated), then both bound ends of an arrow */
export function extractLinks(el: Pick<ElementInput, "kind" | "text" | "data">): Link[];
export function elementLabel(el: Pick<ElementInput, "kind" | "text">): string;
export type ElementSummary =
  | { status: "ok"; id: string; spaceId: string; spaceName: string; kind: ElementKind; label: string }
  | { status: "deleted"; id: string }
  | { status: "private"; id: string };
export interface RelationsResult {
  element: ElementSummary;
  mentions: ElementSummary[];
  mentionedBy: ElementSummary[];
  arrows: ElementSummary[];
}
```

- [ ] **Step 1: 寫失敗的測試**

```ts
it("extracts mentions in order without duplicates", () => {
  expect(extractLinks({ kind: "markdown", text: "看 [[b|乙]] 和 [[a|甲]] 再看 [[b|乙]]", data: {} }))
    .toEqual([{ to: "b", type: "mention" }, { to: "a", type: "mention" }]);
});
it("extracts both bound ends of an arrow", () => {
  expect(extractLinks({ kind: "shape", text: "", data: { type: "arrow", startBinding: { elementId: "c1" }, endBinding: { elementId: "c2" } } }))
    .toEqual([{ to: "c1", type: "arrow" }, { to: "c2", type: "arrow" }]);
  expect(extractLinks({ kind: "shape", text: "", data: { type: "arrow", startBinding: null, endBinding: { elementId: "c2" } } }))
    .toEqual([{ to: "c2", type: "arrow" }]);
  expect(extractLinks({ kind: "shape", text: "", data: { type: "line" } })).toEqual([]);
});
it("ignores malformed mentions", () => {
  expect(extractLinks({ kind: "sticky", text: "[[bad id|x]] [[ok|]] [[x]]", data: {} })).toEqual([{ to: "ok", type: "mention" }]);
});
it("labels elements", () => {
  expect(elementLabel({ kind: "sticky", text: "\n  第一行重點  \n第二行" })).toBe("第一行重點");
  expect(elementLabel({ kind: "shape", text: "" })).toBe("[shape]");
});
```

- [ ] **Step 2: 執行，確認失敗** — Run: `npm test -w server`
- [ ] **Step 3: 實作**（`elementLabel` 原樣搬移）
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(shared): link extraction, element labels and summary types`

### Task 2: element_links 表與維護

**Files:**
- Modify: `server/src/db/schema.ts`, `server/src/store/sqlite-store.ts`, `server/src/store/sync-store.ts`
- Create: `server/src/store/links-writer.ts`
- Test: `server/test/links-store.test.ts`，並修改 `server/test/db.test.ts`

**Interfaces:**
- Produces：
  - `MIGRATIONS: (string | ((db: Database.Database) => void))[]`：字串照舊 `exec`，函式直接呼叫；兩者都在 transaction 內執行。
  - v4：

```sql
CREATE TABLE element_links (
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, type TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, type));
CREATE INDEX element_links_to ON element_links(to_id, type);
```

    接著以函式為所有未刪除的元素回填（`extractLinks`）。
  - `links-writer.ts`：`writeLinks(db, record: { id; kind; text; data })` 先刪除 `from_id = id` 的列再插入；`clearLinks(db, id)` 刪除 `from_id = id` 的列。
- 維護時機：
  - `saveElements` 的每個 upsert → `writeLinks`；每個實際生效的刪除 → `clearLinks`。
  - `deleteSpace` 的連帶刪除 → `clearLinks`。
  - `applyRemoteElement` → `writeLinks`。
  - `clearAllLocal` → 清空 `element_links`。
  - `clearSpaceElements` → 刪除該 space 元素的 links。
  - 指向某元素的 links（`to_id`）**不**隨目標刪除，查詢時才判斷為「已刪除」。

- [ ] **Step 1: 寫失敗的測試**

```ts
const links = () => db.prepare("SELECT from_id, to_id, type FROM element_links ORDER BY from_id, to_id").all();
it("records mentions and arrow ends on save and replaces them on update", () => {
  store.saveElements("s1", { upserts: [md("m1", "看 [[c1|甲]]"), arrow("a1", "c1", "c2")], deletes: [] });
  expect(links()).toEqual([
    { from_id: "a1", to_id: "c1", type: "arrow" }, { from_id: "a1", to_id: "c2", type: "arrow" },
    { from_id: "m1", to_id: "c1", type: "mention" }]);
  store.saveElements("s1", { upserts: [md("m1", "改看 [[c2|乙]]")], deletes: [] });
  expect(links().filter((l: any) => l.from_id === "m1")).toEqual([{ from_id: "m1", to_id: "c2", type: "mention" }]);
});
it("drops an element's own links when it is deleted, also through a space delete", () => {
  store.saveElements("s1", { upserts: [md("m1", "[[c1|甲]]")], deletes: [] });
  store.saveElements("s1", { upserts: [], deletes: ["m1"] });
  expect(links()).toEqual([]);
  store.saveElements("s1", { upserts: [md("m2", "[[c1|甲]]")], deletes: [] });
  store.deleteSpace("s1");
  expect(links()).toEqual([]);
});
it("backfills links when migrating a v3 database", () => {
  // 用 MIGRATIONS 前三項建出 v3 資料庫並直接插入一個含提及的元素列，再 migrate → links 有一列
});
it("keeps links identical after a rebuild from Notion", async () => {
  // 沿用 P3 rebuild 測試的組法：owner 存入含提及與箭頭的元素並 flush 到 FakeNotion，
  // fresh 端 rebuild → fresh 的 element_links 與 owner 的完全相同
});
```

（`md(id, text)` 產生 markdown 元素、`arrow(id, from, to)` 產生帶綁定的箭頭元素，皆為測試檔內 helper。最後兩個測試寫出完整斷言。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): element links table maintained on save, delete and rebuild`

### Task 3: 關聯查詢模組

**Files:**
- Create: `server/src/store/relations.ts`
- Test: `server/test/relations.test.ts`

**Interfaces:**
- Consumes: Task 1 的型別、Task 2 的資料表
- Produces：

```ts
export type Viewer = "owner" | "visitor";
export interface RelationsReader {
  /** one summary per requested id, in the same order */
  lookup(ids: string[], viewer: Viewer): ElementSummary[];
  /** owner only: mentionable elements whose text contains q (case-insensitive), current space first, then newest */
  searchTargets(q: string, opts: { spaceId?: string; limit: number }): Extract<ElementSummary, { status: "ok" }>[];
  /** undefined when the element itself is missing, deleted, or not visible to the viewer */
  relations(id: string, viewer: Viewer): RelationsResult | undefined;
  /** text with mentions of targets the viewer may not see rewritten to [[id|]] */
  redactForViewer(text: string, viewer: Viewer): string;
}
export function createRelationsReader(db: Database.Database): RelationsReader;
```

- 規則見 Global Constraints「可見性」與「關聯的語意」。`searchTargets`：
  - 只回 `ok` 的元素，`kind` 不為 `shape`，元素與 space 都未刪除。
  - `q` 為空字串時回最近更新的元素。
  - 比對 `lower(text) LIKE '%' || lower(q) || '%'`，`%`、`_` 要跳脫。

- [ ] **Step 1: 寫失敗的測試**

測試資料：
- 公開 space `pub` 與隱藏 space `hid`。
- `pub` 內：`p1` 便利貼「公開卡」，內容提及 `h1` 與 `p2`。
- `hid` 內：`h1` 便利貼「秘密卡」。
- `pub` 內另有 `p2` 便利貼，以及綁定 `p1`–`p2` 的箭頭 `ar`。
- 已刪除的 `gone`。

```ts
it("summarizes for the owner and hides private targets from visitors", () => {
  expect(r.lookup(["h1", "p2", "gone", "nope"], "owner")).toEqual([
    { status: "ok", id: "h1", spaceId: "hid", spaceName: "隱藏書", kind: "sticky", label: "秘密卡" },
    { status: "ok", id: "p2", spaceId: "pub", spaceName: "公開書", kind: "sticky", label: "第二張" },
    { status: "deleted", id: "gone" }, { status: "deleted", id: "nope" }]);
  expect(r.lookup(["h1", "gone"], "visitor")).toEqual([{ status: "private", id: "h1" }, { status: "private", id: "gone" }]);
});
it("lists the three kinds of relations", () => {
  const rel = r.relations("p1", "owner")!;
  expect(rel.mentions.map((s) => s.id)).toEqual(["h1", "p2"]);
  expect(r.relations("p2", "owner")!.mentionedBy.map((s) => s.id)).toEqual(["p1"]);
  expect(rel.arrows.map((s) => s.id)).toEqual(["p2"]);
  expect(r.relations("p2", "owner")!.arrows.map((s) => s.id)).toEqual(["p1"]);
});
it("never leaks hidden names to visitors", () => {
  const json = JSON.stringify([r.relations("p1", "visitor"), r.lookup(["h1"], "visitor")]);
  expect(json).not.toContain("秘密卡");
  expect(json).not.toContain("隱藏書");
  expect(r.relations("h1", "visitor")).toBeUndefined();
});
it("redacts labels of mentions the viewer may not see", () => {
  expect(r.redactForViewer("看 [[h1|秘密卡]] 和 [[p2|第二張]] 與 [[gone|舊]]", "visitor"))
    .toBe("看 [[h1|]] 和 [[p2|第二張]] 與 [[gone|]]");
  expect(r.redactForViewer("看 [[h1|秘密卡]]", "owner")).toBe("看 [[h1|秘密卡]]");
});
it("finds mention targets across spaces, current space first, without shapes", () => {
  expect(r.searchTargets("卡", { spaceId: "hid", limit: 10 }).map((s) => s.id)).toEqual(["h1", "p1"]);
  expect(r.searchTargets("100%", { limit: 10 })).toEqual([]);
});
it("treats elements in a deleted space as deleted", () => { /* deleteSpace("pub") → owner lookup p2 → deleted */ });
it("brings back a target restored after deletion", () => { /* 刪除 p2 → deleted；再 upsert p2 → ok */ });
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): relations reader with visibility rules`

### Task 4: 關聯 API 與訪客改寫

**Files:**
- Create: `server/src/http/relation-routes.ts`
- Modify: `server/src/http/app.ts`（`AppDeps` 新增 `relations: RelationsReader`；`main.ts` 與測試 helper 建立後傳入）, `server/src/http/element-routes.ts`, `server/src/main.ts`, `server/test/helpers.ts`
- Test: `server/test/http-relations.test.ts`

**Interfaces:**
- Produces：

| Method & path | 權限 | 成功 | 失敗 |
|---|---|---|---|
| `GET /api/elements/lookup?ids=a,b` | 任何人 | 200 `ElementSummary[]` | 400 `invalid_body`（沒有 ids、超過 200 個、id 格式錯） |
| `GET /api/elements/search?q=&spaceId=&limit=` | 擁有者 | 200 `ElementSummary[]`（limit 預設 20，最大 50） | 401 |
| `GET /api/elements/:id/relations` | 任何人 | 200 `RelationsResult` | 404 `not_found`（不存在、已刪除、或訪客不可見，回應完全相同） |

  - `GET /api/spaces/:id/elements` 給訪客的每個元素：`text = relations.redactForViewer(text, "visitor")`。

- [ ] **Step 1: 寫失敗的測試**（沿用 Task 3 的資料，透過 HTTP）
  - 訪客讀 `pub` 的元素，回應原始字串不含「秘密卡」「隱藏書」，且含 `[[h1|]]`；擁有者讀同一個 space，含「秘密卡」。
  - lookup 對訪客與擁有者的結果同 Task 3。超過 200 個 id → 400。
  - search 訪客 401；擁有者 `q=卡` 有結果。
  - relations 訪客讀 `h1` → 404，與不存在的 id 回應完全相同；讀 `p1` → 200 且不含隱藏名稱。
- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): lookup, search and relations api; redact private mentions for visitors`

### Task 5: 提及解析與顯示

**Files:**
- Modify: `web/src/api/client.ts`（`lookup(ids)`、`searchMentionTargets(q, spaceId)`、`relations(id)`）
- Create: `web/src/cards/mention-resolver.ts`
- Modify: `web/src/cards/markdown.ts`, `web/src/cards/CardView.tsx`, `web/src/styles.css`
- Test: `web/test/mention-resolver.test.ts`，並修改 `web/test/markdown.test.ts`、`web/test/cards.test.tsx`

**Interfaces:**
- Produces：

```ts
// mention-resolver.ts
export interface MentionResolver {
  /** cached summary, or undefined while unknown; asks the server (batched) for unknown ids */
  get(id: string): ElementSummary | undefined;
  /** forget everything, e.g. after a save that may have renamed targets */
  invalidate(): void;
  subscribe(fn: () => void): () => void;
}
export function createMentionResolver(opts: {
  lookup: (ids: string[]) => Promise<ElementSummary[]>;
  setTimer: (fn: () => void, ms: number) => unknown;
  batchMs?: number;      // default 50
  maxBatch?: number;     // default 200
}): MentionResolver;
export const mentionResolver: MentionResolver;   // app-wide instance using api.lookup and window.setTimeout
/** re-renders only when the summaries of these ids change */
export function useMentionSummaries(ids: string[]): Map<string, ElementSummary>;

// markdown.ts
export type MentionView = (id: string, storedLabel: string) => { label: string; className: string; title?: string };
export function renderMarkdown(md: string, view?: MentionView): string;
export function renderSticky(text: string, view?: MentionView): string;
export function mentionIds(text: string): string[];
```

- 顯示規則（`CardView` 建立的 `MentionView`）：

| 摘要 | label | className |
|---|---|---|
| 尚未載入 | 文字中的快照，空的就顯示 `…` | `mention` |
| `ok`，同一 space | `summary.label` | `mention` |
| `ok`，其他 space | `${label} · ${spaceName}` | `mention other-space` |
| `deleted` | `已刪除的內容` | `mention mention-deleted` |
| `private` | `私人內容` | `mention mention-private` |

- `CardView`：
  - 只有 `mentionIds(data.text)` 非空時才呼叫 `useMentionSummaries`。
  - memo comparator 不變；hook 自己訂閱，提及摘要變化時只有用到這些 id 的卡片會重新渲染。
  - 需要知道目前 space 才能判斷「其他 space」，新增 prop `spaceId: string`（加入 comparator）。
- `CanvasPage` 在存檔成功（`lastSavedAt` 改變）時呼叫 `mentionResolver.invalidate()`，因為目標可能剛被改名。

- [ ] **Step 1: 寫失敗的測試**

```ts
// mention-resolver.test.ts
it("batches unknown ids into one lookup and caches the answers", async () => {
  const calls: string[][] = [];
  const r = createMentionResolver({ lookup: async (ids) => { calls.push(ids); return ids.map((id) => ({ status: "deleted", id })); }, setTimer: (fn) => setTimeout(fn, 0) });
  expect(r.get("a")).toBeUndefined(); r.get("b"); r.get("a");
  await flush();
  expect(calls).toEqual([["a", "b"]]);
  expect(r.get("a")).toEqual({ status: "deleted", id: "a" });
  r.get("a"); await flush();
  expect(calls).toHaveLength(1);
});
it("splits more than 200 ids into several lookups", async () => { /* 450 個 id → 3 次呼叫，長度 200, 200, 50 */ });
it("refetches after invalidate and notifies subscribers", async () => { /* invalidate → get 觸發新查詢 → subscriber 被呼叫 */ });
it("keeps working after a failed lookup", async () => { /* 第一次 reject → 仍是 undefined；下一次 get 會再查 */ });

// markdown.test.ts
it("renders mentions through the view", () => {
  const view: MentionView = (id) => id === "x" ? { label: "已刪除的內容", className: "mention mention-deleted" } : { label: "新名", className: "mention" };
  expect(renderSticky("[[a|舊名]] [[x|舊]]", view)).toBe('<a class="mention" data-mention="a">新名</a> <a class="mention mention-deleted" data-mention="x">已刪除的內容</a>');
  expect(renderMarkdown("[[a|舊名]]", view)).toContain(">新名</a>");
});

// cards.test.tsx
it("shows the current label of a mentioned card", async () => {
  // 以 vi.mock 讓 mentionResolver 回傳 { status: "ok", id: "t", spaceId: "s2", spaceName: "別本書", kind: "sticky", label: "新名" }
  // CardView（spaceId "s1"）的文字 "[[t|舊名]]" → 畫面顯示 "新名 · 別本書"
});
it("does not re-render cards without mentions when summaries arrive", () => { /* 用 render 計數驗證 */ });
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**（樣式：`.mention-deleted` 刪除線灰字，`.mention-private` 灰字斜體不帶底線；`.other-space` 與一般提及同色）
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): live mention labels with deleted and private states`

### Task 6: `[[` 選單

**Files:**
- Create: `web/src/cards/MentionMenu.tsx`, `web/src/cards/mention-suggest.ts`, `web/src/cards/mention-query.ts`
- Modify: `web/src/cards/StickyEditor.tsx`, `web/src/cards/MarkdownEditor.tsx`, `web/src/cards/CardView.tsx`（把 `spaceId` 傳給編輯器）, `web/src/styles.css`
- Test: `web/test/mention-menu.test.tsx`

**Interfaces:**
- Produces：

```ts
// mention-query.ts — textarea: the "[[query" right before the caret, or null
export function findMentionQuery(text: string, caret: number): { start: number; query: string } | null;
export function insertMention(text: string, start: number, caret: number, target: { id: string; label: string }):
  { text: string; caret: number };

// MentionMenu.tsx — controlled list; fetches api.searchMentionTargets(query, spaceId) debounced 150ms
export function MentionMenu(props: {
  query: string; spaceId: string;
  position: { left: number; top: number };      // viewport coordinates
  onPick(target: { id: string; label: string }): void;
  onClose(): void;
}): JSX.Element;
export interface MentionMenuHandle { onKeyDown(e: KeyboardEvent): boolean }  // via forwardRef: ArrowUp/ArrowDown/Enter/Escape; true when handled

// mention-suggest.ts — TipTap extension: @tiptap/suggestion with { char: "[[", allowSpaces: true, startOfLine: false }
export function mentionSuggest(opts: { spaceId: string }): Extension;
```

- `findMentionQuery` 規則：
  - 從游標往回找最近的 `[[`，中間不能有 `]` 或換行。
  - query 長度 ≤ 40。
  - 已是完整的 `[[id|label]]` 不算。
- `insertMention`：把 `[[query` 換成 `[[id|label]]`，游標移到其後。label 中的 `]` 與 `|` 換成全形 `］`、`｜`，讓格式不被破壞。
- `MentionMenu`：
  - 以 `createPortal` 掛在 `document.body`，`position: fixed`，寬 320px，最多 8 筆。
  - 每筆顯示 label 與 space 名稱，搜尋中顯示「搜尋中…」，沒有結果顯示「找不到符合的卡片」。
  - 滑鼠點選或 Enter 選取；Escape 或點選單外關閉。關閉時不得觸發卡片的 commit：選單在 `document.body` 上，`useCommitOutside` 要把 `.mention-menu` 視為卡片內部。
- `mention-suggest`：
  - `render()` 回傳的 `onStart` / `onUpdate` 用 `ReactRenderer` 渲染 `MentionMenu`，位置取 `clientRect()` 的左下角。
  - `command` 以 `range` 刪除 `[[query`，插入 `mentionLink` 節點 `{ id, label }`，再補一個空白。
- `StickyEditor`：
  - 在 `onChange` 與 `onSelect` 時用 `findMentionQuery` 決定選單開關。
  - 選單位置用 textarea 的 `getBoundingClientRect()` 左下角（不追游標位置，接受）。
  - 開啟時 ArrowUp/ArrowDown/Enter/Escape 先交給選單；Escape 只關選單，不觸發 commit。

- [ ] **Step 1: 寫失敗的測試**

```ts
it.each([
  ["看 [[認知", 6, { start: 2, query: "認知" }],
  ["[[", 2, { start: 0, query: "" }],
  ["看 [[a|甲]] 後", 11, null],
  ["[[第一行\n第二", 8, null],
  ["看 [[認知 偏誤", 9, { start: 2, query: "認知 偏誤" }],
])("findMentionQuery(%j, %i)", (text, caret, expected) => { expect(findMentionQuery(text, caret)).toEqual(expected); });
it("inserts a mention and keeps the format intact", () => {
  expect(insertMention("看 [[認知 後", 6, 6, { id: "c1", label: "A|B]C" })).toEqual({ text: "看 [[c1|A｜B］C]] 後", caret: 14 });
});
it("lists targets and picks with the keyboard", async () => {
  // vi.mock api.searchMentionTargets → 兩筆；render MentionMenu；ref.onKeyDown(ArrowDown) 再 Enter → onPick 收到第二筆
});
it("says when nothing matches", async () => { /* 回傳 [] → 顯示「找不到符合的卡片」 */ });
it("closes on Escape without committing the sticky note", () => {
  // StickyEditor：輸入 "[[認" → 選單出現；Escape → 選單消失、onCommit 未被呼叫、textarea 值仍為 "[[認"
});
it("picking from the sticky menu writes the mention", async () => {
  // 輸入 "看 [[認" → 選單 → Enter → textarea 值為 "看 [[c1|認知偏誤]]"
});
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 安裝 `@tiptap/suggestion@3.32` 並實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): [[ mention menu for sticky notes and markdown cards`

### Task 7: 跳轉與關聯面板

**Files:**
- Create: `web/src/canvas/RelationsPanel.tsx`
- Modify: `web/src/pages/CanvasPage.tsx`, `web/src/canvas/CanvasToolbar.tsx`, `web/src/styles.css`
- Test: `web/test/relations-panel.test.tsx`

**Interfaces:**
- Consumes: Task 4 API、Task 5 `mentionResolver`
- Produces：
  - `RelationsPanel(props: { elementId: string; refreshKey: unknown; onOpen(summary: ElementSummary): void; onClose(): void })`
    - 讀 `api.relations(elementId)`，`refreshKey` 改變時重讀。
    - 404 時顯示「這個元素還沒存到伺服器」。
    - 依序顯示「提到誰」「誰提到它」「箭頭連到誰」，空的區塊顯示「沒有」。
    - 每一列依狀態顯示（同 Task 5 的顯示規則）；只有 `ok` 可以點。
  - `CanvasPage`：
    - **`onMention` / `onOpen` 的跳轉**：
      - 以 `mentionResolver.get(id)` 或面板傳來的摘要判斷。
      - 同 space → `scrollToContent(target, { fitToContent: true, animate: true })` 並選取。
      - 其他 space → 先 `flushAll(false)`，再導向 `/s/<spaceId>?focus=<id>`。
      - `deleted` / `private` / 未知 → 不動作。
    - **`?focus=<id>`**：畫布第一次拿到 Excalidraw API 時，若場景中有此元素就 `scrollToContent` 並選取，接著用 `history.replaceState` 把 query 拿掉。
    - **工具列**：剛好選取一個元素時顯示「關聯」按鈕（訪客也有），點擊開關面板。面板在選取改變時跟著換元素，取消選取時關閉。`refreshKey` = 最近一次存檔時間。

- [ ] **Step 1: 寫失敗的測試**（`relations-panel.test.tsx`，以 `vi.mock` 控制 `api.relations`）
  - 三個區塊依序顯示，空區塊顯示「沒有」。
  - `deleted` 與 `private` 顯示對應文字且不可點；點 `ok` 的列 → `onOpen` 收到該摘要。
  - 404 → 「這個元素還沒存到伺服器」。
  - `refreshKey` 改變 → 再呼叫一次 `api.relations`。
- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): mention navigation across spaces and relations panel`

### Task 8: e2e 驗收

**Files:**
- Create: `web/e2e/scenarios/mentions.ts`

- [ ] **Step 1: 寫情境**（資料用 owner API 與 `fixtures.ts` 建立）
  1. **文字卡選單**：space A 有文字卡，space B 有便利貼「認知偏誤是什麼」。在 A 的文字卡雙擊後輸入 ` [[認知`，選單出現並含「認知偏誤是什麼 · B」，按 Enter，點空白處。API 讀回的 text 含 `[[<B 卡 id>|認知偏誤是什麼]]`。
  2. **便利貼選單**：同上，改在便利貼中操作，以滑鼠點選選單項目。
  3. **即時名稱**：用 API 把目標便利貼改成「新的名稱」，重新整理 A，提及顯示「新的名稱 · B」。API 讀回的 A 文字未被改寫。
  4. **刪除與還原**：用 API 刪除目標，重新整理 A，顯示「已刪除的內容」。再用 API 存回目標，重新整理後恢復名稱。
  5. **跨 space 跳轉**：點擊提及 → 網址變成 `/s/<B>` 且 query 已移除，目標卡片在畫面內並被選取（`.ts-card-selected` 存在）。
  6. **關聯面板**：
     - 資料：A 的卡片 X 提及 Y，Z 提及 X，X 與 W 之間有箭頭。
     - 選取 X → 點「關聯」→ 三個區塊分別顯示 Y、Z、W。
     - 點 W → 畫面移到 W。
  7. **訪客隱私**：
     - 資料：公開 space P 的卡片提及隱藏 space H 的卡片「秘密卡」。
     - 訪客開啟 P → 卡片顯示「私人內容」，`page.content()` 不含「秘密卡」與 H 的名稱。
     - 訪客的 `GET /api/spaces/P/elements`、`/api/elements/lookup`、`/api/elements/<P 卡>/relations` 回應字串都不含「秘密卡」。
     - 選取該卡片 → 關聯面板顯示「私人內容」。
  8. **選單 Escape**：在便利貼輸入 `[[認` 後按 Escape → 選單關閉，仍在編輯中，textarea 值為原樣。
- [ ] **Step 2: 執行** — Run: `npm run e2e -w web -- mentions`；Expected: `PASS mentions`。失敗就回到對應 task 修正：先加會失敗的單元測試，再修。
- [ ] **Step 3: 全部回歸** — Run: `npm test && npm run e2e -w web`；Expected: 全部 PASS，且 perf 仍達標（載入 ≤ 1000ms、≥ 50fps、打字 ≤ 50ms）
- [ ] **Step 4: Commit** — `test(web): mentions and relations end to end`
