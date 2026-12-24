# P6 全域搜尋 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 spec 3.4 的全域搜尋。
- 搜尋範圍：所有 space 的便利貼、文字卡、圖片標題、框名稱、畫布上的文字圖形與 space 名稱。
- 比對方式：中文部分字串、簡繁互搜、英文不分大小寫、多個關鍵字都要命中。
- 結果：依相關度排序，列出所屬 space、元素類型、命中片段（高亮）與三種關聯，點擊跳到畫布上的位置。
- 訪客只搜得到公開 space，結果中不含任何隱藏內容。

**Architecture:**
- **後端：**
  - 新增 `server/src/search/`。`normalize.ts` 把文字正規化成搜尋用字串：繁轉簡（`opencc-js`，逐字一對一）、英文小寫、去掉 markdown 跳脫的反斜線、移除提及。同時保留「正規化位置 → 原文位置」的對照，用來高亮。
  - 索引表 `search_docs` 搭配 SQLite FTS5 外部內容表 `search_fts`（`tokenize='trigram'`）。和 P5 的 `element_links` 在同樣的時機維護。
  - 查詢時，≥3 字的關鍵字走 FTS（以 bm25 排序），1–2 字的關鍵字用 `instr` 過濾。實測 1 萬筆全表 `instr` 約 7ms、FTS 約 0.2ms。
  - 可見性、摘要與關聯沿用 P5 的 `RelationsReader`。
- **前端：** 新增 `/search?q=` 頁面，以及 space 列表頁與畫布工具列上的搜尋入口。

**Tech Stack:** P2–P5 的技術，伺服器加上 `opencc-js@1.4`（MIT/Apache-2.0，只在伺服器使用）。已驗證 better-sqlite3 內建 SQLite 3.53.4 支援 FTS5 trigram。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`（第 3.4、4、5.5、7 節）

## Global Constraints

- **比對規則（spec 5.5，使用者已同意）：**
  - 中文部分字串；簡繁互搜（索引與查詢都轉成簡體）。
  - 英文不分大小寫、部分字串，不做錯字容忍。
  - 以空白分隔的多個關鍵字**全部**要命中（AND）。
- **正規化**（`normalizeWithMap`，索引與查詢共用，逐個 code point 處理）：
  1. markdown 跳脫 `\` 加上 ASCII 標點 → 去掉反斜線（P4 已知限制：`\*`、`\_`）。
  2. 繁轉簡：`opencc-js` 的 `Converter({ from: "tw", to: "cn" })` 對整段文字轉換。轉換後長度不同時，改成逐字轉換，以保持一對一。
  3. ASCII 轉小寫。
  - 輸出 `{ norm, map }`，`map[i]` 是 `norm[i]` 在原文中的 UTF-16 位置。
- **索引內容**（`indexText(el)`）：
  - 元素 `text` 中的提及 `[[id|label]]` **整段移除**再正規化。label 是快照，可能是隱藏卡片的名稱；若被索引，訪客搜尋隱藏名稱會找到提及它的公開卡片（spec 第 7 節反目標「隱私外洩」）。
  - `shape` 中沒有文字的元素不建索引列。
- **查詢限制**：
  - `q` trim 後 1–200 字元，最多 8 個關鍵字。
  - 結果最多 `limit`（預設 30、上限 100）個元素；候選上限 500。
- **排序**：
  - 有 ≥3 字的關鍵字時，依 FTS bm25 排序。
  - 否則依 `updated_at` 新到舊。
- **片段**：
  - 以「顯示文字」產生：先對訪客做 P5 的 `redactForViewer`，再把提及換成名稱。
  - 視窗為第一個關鍵字第一次出現位置的前 30、後 50 個字元，前後被截斷時加 `…`。
  - `highlights` 是片段文字內所有關鍵字命中的 `[start, end)` 範圍，以 UTF-16 計，不重疊、遞增。
- **效能（spec 第 4 節）**：1 萬個元素時，伺服器處理一次搜尋 ≤ 300ms（Task 3 的測試以 300ms 為上限量測）。
- **隱私**：訪客的結果只含公開且未刪除 space 中的元素；`relations` 沿用 P5 的訪客規則；片段文字與 space 名稱都不含隱藏內容。
- 介面文字繁體中文。類型名稱：便利貼、文字卡、框、圖片、圖形。

## Review Focus

- 訪客搜尋隱藏卡片的名稱 → 不會回傳提及它的公開卡片，結果字串中也找不到該名稱。測試在 Task 3 與 Task 6。
- 用簡體搜尋繁體內容（`认知偏误` → `認知偏誤`），以及反過來 → 都找得到，而且片段高亮的位置正確。測試在 Task 1 與 Task 3。
- 1–2 個字的查詢（`偏`、`認知`）→ 照樣找得到，不會因為 trigram 需要 3 個字而漏掉。測試在 Task 3。
- 刪除卡片、從 Notion 重建後 → 刪除的卡片搜不到，重建後結果與重建前相同。測試在 Task 2。
- 查詢包含 FTS 語法字元（`"`、`*`、`AND`、`(`）→ 當作一般文字比對，不會回 500。測試在 Task 3。

---

## File Structure

```
server/src/search/normalize.ts       # normalizeWithMap、indexText、queryTerms
server/src/search/index-writer.ts    # writeSearch / clearSearch
server/src/search/search.ts          # createSearcher(db, relations)
server/src/http/search-routes.ts     # GET /api/search
server/src/db/schema.ts              # 改：v5
server/src/store/sqlite-store.ts     # 改：維護索引
server/src/store/sync-store.ts       # 改：維護索引
server/src/http/app.ts, server/src/main.ts, server/test/helpers.ts   # 改：接上 searcher
shared/src/search.ts                 # SearchResult 型別
web/src/api/client.ts                # 改：search(q)
web/src/search/Snippet.tsx           # 高亮片段
web/src/pages/SearchPage.tsx         # 搜尋頁
web/src/pages/SpacesPage.tsx         # 改：搜尋框
web/src/canvas/CanvasToolbar.tsx     # 改：搜尋按鈕
web/src/App.tsx                      # 改：/search 路由
web/e2e/scenarios/search.ts
```

---

### Task 1: 正規化

**Files:**
- Create: `server/src/search/normalize.ts`
- Test: `server/test/search-normalize.test.ts`
- Modify: `server/package.json`（新增依賴 `opencc-js@^1.4`）

**Interfaces:**
- Produces：

```ts
export interface Normalized { norm: string; map: number[] }
export function normalizeWithMap(text: string): Normalized;
/** what goes into the search index: mentions removed, then normalized */
export function indexText(text: string): string;
/** whitespace-separated, normalized, deduplicated, empty ones dropped, at most 8 */
export function queryTerms(q: string): string[];
```

- [ ] **Step 1: 安裝依賴** — Run: `npm install -w server opencc-js@^1.4`

- [ ] **Step 2: 寫失敗的測試**

```ts
it("folds traditional and simplified to the same string", () => {
  expect(normalizeWithMap("認知偏誤").norm).toBe(normalizeWithMap("认知偏误").norm);
  expect(normalizeWithMap("頭髮乾燥").norm).toBe("头发干燥");
});
it("lowercases ASCII and drops markdown escapes, keeping a position map", () => {
  const n = normalizeWithMap("A\\*b 認");
  expect(n.norm).toBe("a*b 认");
  expect(n.map).toEqual([0, 2, 3, 4, 5]);
});
it("keeps surrogate pairs whole", () => {
  const n = normalizeWithMap("🧠認");
  expect(n.norm).toBe("🧠认");
  expect(n.map).toEqual([0, 1, 2]);
});
it("removes mentions from indexed text", () => {
  expect(indexText("看 [[h1|秘密卡]] 的說法")).toBe("看  的说法");
});
it("splits queries into normalized terms", () => {
  expect(queryTerms("  認知   偏誤 認知 ")).toEqual(["认知", "偏误"]);
  expect(queryTerms("a b c d e f g h i j")).toHaveLength(8);
  expect(queryTerms("   ")).toEqual([]);
});
```

- [ ] **Step 3: 執行，確認失敗**
- [ ] **Step 4: 實作**（converter 在模組載入時建立一次）
- [ ] **Step 5: 執行，確認通過** — Run: `npm test -w server && npm run typecheck -w server`
- [ ] **Step 6: Commit** — `feat(server): search text normalization with simplified/traditional folding`

### Task 2: 搜尋索引表與維護

**Files:**
- Create: `server/src/search/index-writer.ts`
- Modify: `server/src/db/schema.ts`, `server/src/store/sqlite-store.ts`, `server/src/store/sync-store.ts`
- Test: `server/test/search-index.test.ts`，並修改 `server/test/db.test.ts`（版本號用 `MIGRATIONS.length`，已是如此）

**Interfaces:**
- Produces：
  - v5 migration（函式）：

```sql
CREATE TABLE search_docs (rowid INTEGER PRIMARY KEY, element_id TEXT NOT NULL UNIQUE, norm TEXT NOT NULL);
CREATE VIRTUAL TABLE search_fts USING fts5(norm, content='search_docs', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER search_docs_ai AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts(rowid, norm) VALUES (new.rowid, new.norm); END;
CREATE TRIGGER search_docs_ad AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, norm) VALUES ('delete', old.rowid, old.norm); END;
CREATE TRIGGER search_docs_au AFTER UPDATE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, norm) VALUES ('delete', old.rowid, old.norm);
  INSERT INTO search_fts(rowid, norm) VALUES (new.rowid, new.norm); END;
```

    接著為所有未刪除的元素回填。
  - `writeSearch(db, el: { id; text })`：`indexText(text)` 為空字串時刪除該列；否則 upsert（`ON CONFLICT(element_id) DO UPDATE SET norm`）。
  - `clearSearch(db, id)`。
  - 呼叫時機與 P5 的 `writeLinks` / `clearLinks` 完全相同（save upsert、生效的 delete、`deleteSpace` 連帶刪除、`applyRemoteElement`、`clearAllLocal`、`clearSpaceElements`）。兩個 writer 的 prepared statement 以 `WeakMap<Database, …>` 快取（順便處理 P5 延後的小問題）。

- [ ] **Step 1: 寫失敗的測試**

```ts
const docs = () => db.prepare("SELECT element_id, norm FROM search_docs ORDER BY element_id").all();
const fts = (q: string) => db.prepare("SELECT d.element_id FROM search_fts f JOIN search_docs d ON d.rowid = f.rowid WHERE search_fts MATCH ? ORDER BY d.element_id").pluck().all(q);
it("indexes saved text and keeps FTS in sync on update and delete", () => {
  store.saveElements("s1", { upserts: [sticky("a", "認知偏誤"), sticky("b", "系統一")], deletes: [] });
  expect(docs()).toEqual([{ element_id: "a", norm: "认知偏误" }, { element_id: "b", norm: "系统一" }]);
  expect(fts('"知偏误"')).toEqual(["a"]);
  store.saveElements("s1", { upserts: [sticky("a", "定錨效應")], deletes: ["b"] });
  expect(fts('"知偏误"')).toEqual([]);
  expect(fts('"锚效应"')).toEqual(["a"]);
  expect(docs().map((d: any) => d.element_id)).toEqual(["a"]);
});
it("does not index mention labels or empty shapes", () => {
  store.saveElements("s1", { upserts: [sticky("m", "看 [[h1|秘密卡]]"), shape("x", "")], deletes: [] });
  expect(docs()).toEqual([{ element_id: "m", norm: "看 " }]);
});
it("drops a deleted space's elements from the index", () => { /* deleteSpace → docs 為空，fts 查不到 */ });
it("backfills when migrating a v4 database", () => { /* 同 P5 links 回填測試寫法 */ });
it("rebuild from Notion produces the same index", async () => { /* 同 P5 links 的重建測試寫法，比對 docs() */ });
```

（`sticky`、`shape` 為測試檔內 helper。最後三個測試寫出完整斷言。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w server && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): fts5 trigram search index maintained with element writes`

### Task 3: 搜尋查詢

**Files:**
- Create: `shared/src/search.ts`（並由 `shared/src/index.ts` 匯出）, `server/src/search/search.ts`
- Test: `server/test/search.test.ts`

**Interfaces:**
- Consumes: Task 1、Task 2、P5 `RelationsReader`（`relations(id, viewer)`、`redactForViewer`）
- Produces：

```ts
// shared/src/search.ts
export interface Snippet { text: string; highlights: [number, number][] }
export interface ElementHit {
  element: Extract<ElementSummary, { status: "ok" }>;
  snippet: Snippet;
  relations: { mentions: ElementSummary[]; mentionedBy: ElementSummary[]; arrows: ElementSummary[] };
}
export interface SpaceHit { id: string; name: string; isPublic: boolean }
export interface SearchResult { query: string; spaces: SpaceHit[]; elements: ElementHit[] }

// server/src/search/search.ts
export interface Searcher { search(q: string, viewer: Viewer, opts: { limit: number }): SearchResult }
export function createSearcher(db: Database.Database, relations: RelationsReader): Searcher;
/** exported for tests */
export function buildSnippet(display: string, terms: string[]): Snippet;
```

- 查詢流程：
  1. `terms = queryTerms(q)`；為空 → 回空結果。
  2. ≥3 字的 terms 組成 FTS 查詢：每個 term 包成 `"..."`，內部的 `"` 寫成 `""`，以 ` AND ` 連接。其餘 terms 以 `instr(d.norm, ?) > 0` 過濾。
  3. 只取元素與 space 都未刪除者；訪客另加 `s.is_public = 1`。候選上限 500，套用排序規則後取 `limit`。
  4. 每筆結果：
     - `element` = `relations.relations(id, viewer).element`
     - `relations` = 同一次呼叫的三種關聯
     - `snippet` = `buildSnippet(display, terms)`，`display` 依 Global Constraints「片段」規則產生
  5. `spaces`：未刪除的 space（訪客只看公開），正規化後的名稱包含所有 terms，依 `created_at` 新到舊。
- `buildSnippet`：
  - 先 `normalizeWithMap(display)`，在 `norm` 中找出每個 term 的所有出現位置，再用 `map` 換回原文位置。
  - 依 Global Constraints 決定視窗並計算 `highlights`。
  - 沒有任何命中時（例如只命中被移除的內容），回傳 `display` 的前 80 字、`highlights: []`。

- [ ] **Step 1: 寫失敗的測試**

資料：公開 space「公開書」、隱藏 space「隱藏書」。元素：
- `p1` 便利貼「認知偏誤會讓我們高估自己」
- `p2` 文字卡「# 系統一\n快速直覺 [[h1|秘密卡]]」
- `h1` 便利貼「秘密卡 偏誤」，在隱藏書中
- 箭頭 `p1`→`p2`

```ts
it("matches traditional text with a simplified query and highlights the right characters", () => {
  const r = s.search("认知偏误", "owner", { limit: 10 });
  expect(r.elements.map((e) => e.element.id)).toEqual(["p1"]);
  const { text, highlights } = r.elements[0]!.snippet;
  expect(text.slice(...highlights[0]!)).toBe("認知偏誤");
});
it("finds one- and two-character queries", () => {
  expect(s.search("偏", "owner", { limit: 10 }).elements.map((e) => e.element.id).sort()).toEqual(["h1", "p1"]);
  expect(s.search("直覺", "owner", { limit: 10 }).elements.map((e) => e.element.id)).toEqual(["p2"]);
});
it("requires every term", () => {
  expect(s.search("認知 系統", "owner", { limit: 10 }).elements).toEqual([]);
  expect(s.search("認知 高估", "owner", { limit: 10 }).elements.map((e) => e.element.id)).toEqual(["p1"]);
});
it("returns relations and space hits", () => {
  const r = s.search("公開", "owner", { limit: 10 });
  expect(r.spaces.map((x) => x.name)).toEqual(["公開書"]);
  const p1 = s.search("高估", "owner", { limit: 10 }).elements[0]!;
  expect(p1.relations.arrows.map((x) => x.id)).toEqual(["p2"]);
});
it("keeps hidden content away from visitors", () => {
  expect(s.search("偏", "visitor", { limit: 10 }).elements.map((e) => e.element.id)).toEqual(["p1"]);
  const json = JSON.stringify([s.search("秘密卡", "visitor", { limit: 10 }), s.search("快速", "visitor", { limit: 10 }), s.search("書", "visitor", { limit: 10 })]);
  expect(json).not.toContain("秘密卡");
  expect(json).not.toContain("隱藏書");
  expect(s.search("秘密卡", "visitor", { limit: 10 }).elements).toEqual([]);
});
it("does not match mention labels even for the owner", () => {
  expect(s.search("秘密卡", "owner", { limit: 10 }).elements.map((e) => e.element.id)).toEqual(["h1"]);
});
it("treats FTS syntax as plain text", () => {
  for (const q of ['"', "a*", "AND", "(偏", 'x" OR "y', "NEAR(a b)"]) expect(() => s.search(q, "owner", { limit: 10 })).not.toThrow();
});
it("builds snippets with ellipses and all highlights in the window", () => {
  const long = "前".repeat(40) + "認知" + "後".repeat(10) + "認知" + "尾".repeat(80);
  const sn = buildSnippet(long, ["认知"]);
  expect(sn.text.startsWith("…")).toBe(true);
  expect(sn.text.endsWith("…")).toBe(true);
  expect(sn.highlights.map(([a, b]) => sn.text.slice(a, b))).toEqual(["認知", "認知"]);
});
it("searches 10k elements within 300ms", () => {
  // 另建一個 space，存入 1 萬個便利貼（文字取 4 句範例中文輪替，加上編號）
  for (const q of ["認知", "偏誤會讓", "編號 9999"]) {
    const t = performance.now(); s.search(q, "owner", { limit: 30 });
    expect(performance.now() - t).toBeLessThan(300);
  }
});
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w server && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): global search with ranking, snippets and relations`

### Task 4: 搜尋 API

**Files:**
- Create: `server/src/http/search-routes.ts`
- Modify: `server/src/http/app.ts`（`AppDeps` 新增 `search: Searcher`）, `server/src/main.ts`, `server/test/helpers.ts`
- Test: `server/test/http-search.test.ts`

**Interfaces:**
- Produces: `GET /api/search?q=<text>&limit=<n>` → 200 `SearchResult`（任何人；viewer 由登入狀態決定）。
  - `q` 缺少、trim 後為空或超過 200 字 → 400 `invalid_body`。
  - `limit` 不是 1–100 的整數 → 400。
  - 套用 `/api/*` 既有的大小限制以外，不另外限速。

- [ ] **Step 1: 寫失敗的測試**：沿用 Task 3 的資料（透過 HTTP）。
  - 擁有者與訪客各搜一次「偏」，結果不同。
  - 訪客的回應原始字串不含隱藏名稱。
  - 400 的三種情況。
- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w server && npm run typecheck -w server`
- [ ] **Step 5: Commit** — `feat(server): search api`

### Task 5: 搜尋頁

**Files:**
- Modify: `web/src/api/client.ts`（`search(q: string, limit = 30): Promise<SearchResult>`）, `web/src/App.tsx`, `web/src/pages/SpacesPage.tsx`, `web/src/canvas/CanvasToolbar.tsx`, `web/src/styles.css`
- Create: `web/src/search/Snippet.tsx`, `web/src/pages/SearchPage.tsx`
- Test: `web/test/search-page.test.tsx`

**Interfaces:**
- Produces：
  - `Snippet({ snippet }: { snippet: Snippet })`：把 `highlights` 範圍包成 `<mark>`，其餘為純文字節點。一律用 React 元素組出，**不用** `dangerouslySetInnerHTML`。
  - `SearchPage`（路由 `/search`）：
    - 搜尋框 `aria-label="搜尋"`，初始值取網址 `q`。
    - 輸入後 250ms 送出查詢，並以 `history.replaceState` 更新網址的 `q`。
    - 結果分兩區：
      - 「書」：space 名稱連結到 `/s/:id`。
      - 「卡片」：每筆顯示類型（便利貼/文字卡/框/圖片/圖形）、名稱、space 名稱、片段，以及有內容時才顯示的三行關聯（「提到：」「被提到：」「箭頭：」，項目依 P5 規則顯示，`ok` 可點）。
    - 點卡片名稱或片段 → `/s/<spaceId>?focus=<id>`。
    - 狀態文字：沒有結果顯示「找不到符合「<q>」的內容」；搜尋中顯示「搜尋中…」；錯誤顯示「搜尋失敗，請稍後再試」。
    - 頁首有「← 所有 space」。
  - 入口：
    - `SpacesPage` 頁首加搜尋框（`placeholder="搜尋所有 space…"`），按 Enter 導向 `/search?q=…`。
    - `CanvasToolbar` 加「搜尋」按鈕，導向 `/search`（離開畫布時的存檔沿用 P4 的卸載流程）。

- [ ] **Step 1: 寫失敗的測試**（`vi.mock` 控制 `api.search`）

```ts
it("highlights matches without injecting HTML", () => {
  const { container } = render(<Snippet snippet={{ text: "看<b>認知</b>偏誤", highlights: [[10, 12]] }} />);
  expect(container.querySelector("mark")!.textContent).toBe("偏誤");
  expect(container.querySelector("b")).toBeNull();
});
it("searches as you type and lists cards with relations", async () => {
  // api.search 回傳一筆 element（label「認知偏誤」、spaceName「書 A」、snippet、relations.mentions 一筆 ok「乙卡」）與一筆 space
  // 輸入「認知」→ 250ms 後呼叫 api.search("認知", 30)，畫面出現「文字卡」「認知偏誤」「書 A」「提到：」「乙卡」，以及「書」區的 space 連結
});
it("says when nothing matches", async () => { /* 回傳空結果 → 「找不到符合「xyz」的內容」 */ });
it("links results to the card on its canvas", async () => { /* 卡片名稱連結 href 為 /s/<spaceId>?focus=<id> */ });
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): search page with highlighted snippets and relations`

### Task 6: e2e 驗收

**Files:**
- Create: `web/e2e/scenarios/search.ts`

- [ ] **Step 1: 寫情境**（資料用 owner API 建立）
  1. **簡繁互搜**：在 space 列表頁的搜尋框輸入 `认知偏误` 並按 Enter → 網址為 `/search?q=认知偏误`，結果含繁體卡片「認知偏誤是什麼」，`mark` 文字為「認知偏誤」。
  2. **短查詢與 AND**：搜「偏」找到兩張；搜「偏 系統」只剩同時含兩者的那張。
  3. **關聯**：結果卡片的「提到：」列出它提及的卡片名稱，點擊後跳到那張卡片的畫布。
  4. **跳轉**：點結果的卡片名稱 → 進入 `/s/<space>`，目標卡片被選取（`.canvas-page.ts-card-selected`）。
  5. **space 名稱**：搜 space 名稱的一部分 → 「書」區出現該 space，點擊進入。
  6. **訪客**：
     - 資料：公開書中的卡片提及隱藏書中的「秘密卡」。
     - 訪客搜「秘密卡」→ 「找不到符合」。
     - 訪客搜公開卡的內容 → 找得到，且 `page.content()` 不含「秘密卡」「隱藏書」。
  7. **畫布入口**：在畫布按「搜尋」→ 進入 `/search`，搜尋框有焦點。
- [ ] **Step 2: 執行** — Run: `npm run e2e -w web -- search`；Expected: `PASS search`
- [ ] **Step 3: 全部回歸** — Run: `npm test && npm run e2e -w web`；Expected: 全部 PASS，perf 仍達標
- [ ] **Step 4: Commit** — `test(web): global search end to end`
