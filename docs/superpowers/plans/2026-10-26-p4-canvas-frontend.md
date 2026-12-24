# P4 畫布編輯器前端 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一個能在瀏覽器裡使用的網頁 app。功能：登入、管理 space（建立、改名、公開/隱藏、刪除）、在 Excalidraw 畫布上新增便利貼與 markdown 文字卡（所見即所得編輯），以及手繪、框、箭頭。所有變更自動存檔，並顯示「已存到伺服器 / 已同步到 Notion」狀態。訪客只能唯讀觀看公開的 space。

**Architecture:**
- 新增 npm workspace `web/`：Vite + React + TypeScript 的 SPA，開發時把 `/api` proxy 到 P2/P3 的後端。
- 畫布用 Excalidraw 0.18.1，卡片沿用 P1 spike 驗證過的方案 A：`embeddable` 元素加 `renderEmbeddable`。
- 純邏輯拆成可單元測試的模組，用 vitest + jsdom 測：
  - Excalidraw 元素 ↔ `ElementRecord` 的對應
  - 存檔佇列
  - markdown 轉 HTML 與編輯器擴充
  - 狀態文字
- 畫布整合與效能用 playwright-core 驅動本機 Chrome 做 e2e，測試會自己啟動一個不連 Notion 的後端與 `vite preview`。

**Tech Stack:**
- 執行與 UI：`react@19.3`、`@excalidraw/excalidraw@0.18.1`（固定版本）、`wouter@3`（路由）
- 文字卡編輯器：`@tiptap/react` / `@tiptap/starter-kit` / `@tiptap/markdown` / `@tiptap/pm` 3.32
- 靜態渲染：`marked@18` 加 `dompurify@3`
- 建置與測試：`vite@8`、`vitest@5`、`jsdom`、`@testing-library/react@16`、`playwright-core@1.64`

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`（第 3、4、5.1、5.6 節）
**P1 結果：** `docs/superpowers/spikes/2026-10-26-excalidraw-spike-results.md`（「P4 必須處理的事項」與「資料模型」）

## Global Constraints

- **效能是第一優先（spec 第 4 節）。** 驗收以 Task 9 的 e2e 量測為準，在使用者的 Mac 上用 production build：
  - 500 個元素的 space：從開始導覽到第一張卡片出現 ≤ 1000ms
  - 用滾輪平移時平均 ≥ 50fps
  - 文字卡打字延遲平均 ≤ 50ms
- **卡片元素格式**（P1 定案）：
  - Excalidraw `embeddable`，`link = "thinkspace://card/<id>"`
  - 畫布上 `customData = { kind: "sticky" | "markdown", text: string }`
- **內容以 `ElementRecord.text` 為準**（P3 約定）：
  - 存到後端時，`data.customData` 只保留 `{ kind }`，文字只放在 `text`。
  - 從後端載入時，用 `text` 填回 `customData.text`。
  - 框也一樣：`text` = 框名稱，載入時以 `text` 覆蓋 `name`。
  - 其他圖形的 `data` 原樣保存。
- **提及語法 `[[<id>|<顯示文字>]]` 在編輯前後必須逐字元相同**，id 格式 `^[A-Za-z0-9_-]{1,64}$`。P4 只負責保存與顯示，`[[` 選單與跳轉屬於 P5。
- **卡片元件**（P1 必須處理的事項 1–3）：
  - `React.memo`，用 external store 訂閱「編輯中的卡片」，`renderEmbeddable` callback 引用不變。
  - 雙擊任何卡片直接進入編輯。
  - 選取卡片時隱藏 Excalidraw 的連結彈窗。
- **滾輪**：維持 Excalidraw 預設（P1 決定）：未啟用的卡片上滾動畫布，編輯中的卡片捲動內容。
- **存檔**：
  - 最後一次變更後 800ms 送出；同一時間只有一個請求；每個請求最多 500 筆。
  - 失敗以 1s、2s、4s… 重試，最多間隔 30s。
  - 頁面隱藏（`pagehide` / `visibilitychange`）時立即以 `fetch(..., { keepalive: true })` 送出。
  - 仍有未存變更時，關閉頁面要跳出瀏覽器的離開確認。
- **圖片工具在 P7 之前關閉**（`UIOptions.tools.image = false`），因為後端還不保存圖片檔。
- Excalidraw 的「開啟檔案」「存到檔案」「清除畫布」關閉，避免一鍵清空整個 space。
- 介面文字一律繁體中文；Excalidraw 設 `langCode="zh-TW"`。
- 不使用 React StrictMode（P1：會讓 Excalidraw 重複掛載並干擾量測）。
- 所有 markdown 轉成 HTML 後都要經過 DOMPurify。訪客會看到這些內容，且內容可能被手動改過。
- **已知限制（接受）：**
  - 提及放在粗體裡，存回時粗體會在提及前後斷開。
  - 文字中單獨的 `*`、`_` 存回時會變成 `\*`、`\_`。顯示效果相同，P6 搜尋時再去掉跳脫符號。

## 開發方式（README 會寫進去）

```bash
# 終端機 1：後端（repo 根目錄 .env 需有 OWNER_PASSWORD、SESSION_SECRET；本機 http 開發要加 COOKIE_SECURE=false）
npm run dev -w server
# 終端機 2：前端，http://localhost:5173
npm run dev -w web
```

## Review Focus

- 打完字 800ms 內就關掉分頁 → 這次修改仍然要送到伺服器（keepalive）。Task 3 測佇列的 `flushNow({ keepalive: true })`，Task 7 的 e2e 測真的關閉頁面。
- 存檔時伺服器暫時掛掉（5xx 或網路錯誤）→ 狀態顯示「未儲存，重試中」，恢復後自動存進去，不遺失任何修改。Task 3。
- 編輯含提及的文字卡 → `[[id|label]]` 逐字元保留，不被跳脫。Task 4。
- 訪客打開隱藏或不存在的 space → 顯示「找不到這個 space」頁面，不是空白畫面或錯誤畫面。Task 7。
- 刪除卡片後在存檔前按 ⌘Z 還原 → 伺服器最後仍保有這張卡片，不會被刪掉。Task 3。

---

## File Structure

```
package.json                         # workspaces 加入 "web"；test 同時跑 server 與 web
web/package.json
web/tsconfig.json
web/vite.config.ts                   # /api proxy（dev 與 preview），vitest 設定
web/index.html
web/src/main.tsx
web/src/App.tsx                      # 路由與登入狀態
web/src/styles.css
web/src/api/client.ts                # 後端 API
web/src/auth/auth.tsx                # AuthProvider、useAuth
web/src/pages/LoginPage.tsx
web/src/pages/SpacesPage.tsx
web/src/pages/CanvasPage.tsx
web/src/pages/NotFoundPage.tsx
web/src/canvas/element-mapping.ts    # Excalidraw 元素 ↔ ElementRecord
web/src/canvas/new-card.ts           # 建立卡片元素
web/src/canvas/save-queue.ts         # 自動存檔佇列
web/src/canvas/save-status.ts        # 狀態文字
web/src/canvas/SaveStatusBadge.tsx
web/src/canvas/CanvasToolbar.tsx
web/src/cards/card-store.ts          # 編輯中卡片的 external store
web/src/cards/CardView.tsx
web/src/cards/StickyEditor.tsx
web/src/cards/MarkdownEditor.tsx
web/src/cards/markdown.ts            # markdown → 安全 HTML、TipTap 擴充清單
web/src/cards/mention-link.ts        # TipTap 提及節點
web/test/*.test.ts(x)
web/e2e/harness.ts                   # 啟動後端與 preview、瀏覽器
web/e2e/run.ts                       # e2e 進入點
web/e2e/scenarios/*.ts
web/README.md
```

---

### Task 1: web workspace 與 API client

**Files:**
- Modify: `package.json`（`"workspaces": ["shared", "server", "web"]`；`"test": "npm test -w server && npm test -w web"`）
- Create: `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`（暫時只顯示「Think Space」）, `web/src/api/client.ts`
- Test: `web/test/api-client.test.ts`

**Interfaces:**
- Produces（`api/client.ts`）：

```ts
export class ApiError extends Error { constructor(public status: number, public code: string, public body: unknown) }
export interface SyncStatus {
  enabled: boolean; pending?: number; failing?: number; lastError?: string | null;
  lastSuccessAt?: number | null; rebuild?: unknown | null; lastRebuildSkipped?: unknown[];
}
export const api = {
  login(password: string): Promise<void>,
  logout(): Promise<void>,
  me(): Promise<{ owner: boolean }>,
  listSpaces(): Promise<SpaceRecord[]>,
  createSpace(name: string): Promise<SpaceRecord>,
  updateSpace(id: string, patch: { name?: string; isPublic?: boolean }): Promise<SpaceRecord>,
  deleteSpace(id: string): Promise<void>,
  getElements(spaceId: string): Promise<{ space: SpaceRecord; elements: ElementRecord[] }>,
  saveElements(spaceId: string, batch: SaveBatch, opts?: { keepalive?: boolean }): Promise<SaveResult>,
  syncStatus(): Promise<SyncStatus>,
};
```

  - 所有請求都帶 `credentials: "same-origin"`，JSON body 帶 `content-type: application/json`。
  - 非 2xx 一律丟 `ApiError(status, body.error ?? "http_<status>", body)`。
  - 網路錯誤丟 `ApiError(0, "network", null)`。
- `vite.config.ts`：
  - `server.proxy` 與 `preview.proxy` 都把 `/api` 轉到 `process.env.API_TARGET ?? "http://localhost:8787"`。
  - `test.environment = "jsdom"`，`test.include = ["test/**/*.test.ts?(x)"]`。
- `web/package.json` scripts：`dev`、`build`（`tsc --noEmit && vite build`）、`preview`、`test`（`vitest run`）、`typecheck`、`e2e`（`tsx e2e/run.ts`）。

- [ ] **Step 1: 建立 workspace 並安裝依賴**

```bash
npm install -w web react@19.3 react-dom@19.3 @excalidraw/excalidraw@0.18.1 wouter@3 \
  @tiptap/react@3.32 @tiptap/starter-kit@3.32 @tiptap/markdown@3.32 @tiptap/pm@3.32 @tiptap/core@3.32 \
  marked@18 dompurify@3 @think/shared@*
npm install -w web -D typescript@^5.9 vite@8 @vitejs/plugin-react@6 vitest@5 jsdom @testing-library/react@16 \
  @testing-library/dom @types/react @types/react-dom @types/dompurify playwright-core@1.64 tsx
```

（先建立只有 `name: "@think/web"`、`private`、`type: module` 的 `web/package.json`，再執行上面的指令。）

- [ ] **Step 2: 寫失敗的測試 `web/test/api-client.test.ts`**

以 `vi.stubGlobal("fetch", …)` 記錄呼叫並回應：

```ts
it("saves elements with credentials, JSON body and keepalive when asked", async () => {
  const calls = stubFetch(200, { savedAt: 1, versions: { e1: 1 } });
  const res = await api.saveElements("s1", { upserts: [], deletes: ["e1"] }, { keepalive: true });
  expect(res).toEqual({ savedAt: 1, versions: { e1: 1 } });
  expect(calls[0]).toMatchObject({ url: "/api/spaces/s1/elements", init: { method: "PUT", credentials: "same-origin", keepalive: true } });
  expect(JSON.parse(calls[0]!.init.body)).toEqual({ upserts: [], deletes: ["e1"] });
});
it("turns error responses into ApiError with the server code", async () => {
  stubFetch(409, { error: "element_in_other_space", id: "x" });
  await expect(api.saveElements("s1", { upserts: [], deletes: [] })).rejects.toMatchObject({ status: 409, code: "element_in_other_space" });
});
it("reports network failures as status 0", async () => {
  vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
  await expect(api.me()).rejects.toMatchObject({ status: 0, code: "network" });
});
it("encodes space ids in paths", async () => {
  const calls = stubFetch(200, { space: {}, elements: [] });
  await api.getElements("a/b");
  expect(calls[0]!.url).toBe("/api/spaces/a%2Fb/elements");
});
```

（`stubFetch(status, body)` 為測試檔內的 helper，回傳記錄 `{ url, init }` 的陣列。）

- [ ] **Step 3: 執行，確認失敗** — Run: `npm test -w web`；Expected: FAIL，找不到 `../src/api/client`
- [ ] **Step 4: 實作 `api/client.ts`、Vite 設定與最小 App**
- [ ] **Step 5: 執行，確認通過** — Run: `npm test && npm run typecheck -w web && npm run build -w web`；Expected: server 與 web 測試全部 PASS，build 成功
- [ ] **Step 6: Commit** — `feat(web): scaffold web workspace and api client`

### Task 2: 元素對應與新卡片

**Files:**
- Create: `web/src/canvas/element-mapping.ts`, `web/src/canvas/new-card.ts`
- Test: `web/test/element-mapping.test.ts`

**Interfaces:**
- Produces：

```ts
export const CARD_LINK_PREFIX = "thinkspace://card/";
export type CardKind = "sticky" | "markdown";
export interface CardData { kind: CardKind; text: string }
export const isCard = (el: { type: string; link?: string | null }): boolean;
export function cardData(el: ExcalidrawElement): CardData | null;

/** every scene element is saved; deleted ones are handled by the save queue, not here */
export function toInput(el: ExcalidrawElement): ElementInput;
export function fromRecord(rec: ElementRecord): ExcalidrawElement;
/** Excalidraw z-order: ascending fractional `index`, ties by id */
export function sortForScene(els: ExcalidrawElement[]): ExcalidrawElement[];

// new-card.ts
export const CARD_SIZE: Record<CardKind, { width: number; height: number; backgroundColor: string }> = {
  sticky: { width: 200, height: 200, backgroundColor: "#fff3a3" },
  markdown: { width: 400, height: 500, backgroundColor: "#ffffff" },
};
export const STICKY_COLORS = ["#fff3a3", "#ffd6a5", "#caffbf", "#a0c4ff", "#ffc6ff"];
/** a card centred on (x, y) in scene coordinates */
export function newCard(kind: CardKind, center: { x: number; y: number }): ExcalidrawElement;
```

- `toInput` 規則：

| 元素 | kind | text | data |
|---|---|---|---|
| 卡片 | `customData.kind` | `customData.text` | 元素本身，`customData` 只留 `{ kind }` |
| `frame` | `"frame"` | `name ?? ""` | 元素本身 |
| `image` | `"image"` | `customData?.title ?? ""` | 元素本身 |
| `text` | `"shape"` | `el.text` | 元素本身 |
| 其他 | `"shape"` | `""` | 元素本身 |

- `fromRecord`：
  - `kind` 為 `sticky`/`markdown` → `{ ...data, customData: { kind, text: rec.text } }`
  - `kind` 為 `frame` → `{ ...data, name: rec.text }`
  - 其他 → `data` 原樣
- `newCard`：沿用 spike 作法，用 `convertToExcalidrawElements` 建立 rectangle，再改成 `type: "embeddable"`，加上 `link`（含新 id）與 `customData: { kind, text: "" }`；`roundness: null`、`strokeColor: "#bbbbbb"`、`fillStyle: "solid"`。

- [ ] **Step 1: 寫失敗的測試**

```ts
it("strips card text out of data and puts it back on load", () => {
  const card = { ...newCard("markdown", { x: 0, y: 0 }), customData: { kind: "markdown", text: "# 標題\n[[a1|另一張]]" } } as any;
  const input = toInput(card);
  expect(input).toMatchObject({ id: card.id, kind: "markdown", text: "# 標題\n[[a1|另一張]]" });
  expect((input.data as any).customData).toEqual({ kind: "markdown" });
  const back = fromRecord({ ...input, spaceId: "s1", version: 1, updatedAt: 1 });
  expect((back as any).customData).toEqual({ kind: "markdown", text: "# 標題\n[[a1|另一張]]" });
  expect(back.link).toBe(`${CARD_LINK_PREFIX}${card.id}`);
});
it("uses the record text as the frame name", () => {
  const frame = { id: "f1", type: "frame", name: "舊名", index: "a0" } as any;
  expect(toInput(frame)).toMatchObject({ kind: "frame", text: "舊名" });
  expect(fromRecord({ id: "f1", spaceId: "s", kind: "frame", text: "在 Notion 改的名", data: frame, version: 1, updatedAt: 1 }).name)
    .toBe("在 Notion 改的名");
});
it("keeps shapes untouched and indexes text elements", () => {
  const arrow = { id: "a", type: "arrow", startBinding: { elementId: "c1" } } as any;
  expect(toInput(arrow)).toEqual({ id: "a", kind: "shape", text: "", data: arrow });
  expect(toInput({ id: "t", type: "text", text: "手寫標註" } as any)).toMatchObject({ kind: "shape", text: "手寫標註" });
});
it("creates centred cards with the right size and colour", () => {
  const s = newCard("sticky", { x: 100, y: 100 });
  expect(s).toMatchObject({ type: "embeddable", x: 0, y: 0, width: 200, height: 200, backgroundColor: "#fff3a3" });
  expect(cardData(s)).toEqual({ kind: "sticky", text: "" });
  expect(isCard(s)).toBe(true);
  expect(isCard({ type: "embeddable", link: "https://youtube.com" })).toBe(false);
});
it("sorts by fractional index", () => {
  const els = [{ id: "b", index: "a2" }, { id: "a", index: "a1" }, { id: "c", index: "a1" }] as any[];
  expect(sortForScene(els).map(e => e.id)).toEqual(["a", "c", "b"]);
});
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作兩個模組**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): excalidraw element mapping and card factory`

### Task 3: 自動存檔佇列

**Files:**
- Create: `web/src/canvas/save-queue.ts`
- Test: `web/test/save-queue.test.ts`

**Interfaces:**
- Consumes: Task 1 `ApiError`、Task 2 `toInput`
- Produces：

```ts
export type SaveQueueState =
  | { status: "saved"; lastSavedAt: number | null }
  | { status: "pending" | "saving"; dirty: number }
  | { status: "error"; dirty: number; message: string; retryInMs: number }
  | { status: "readonly"; dirty: number };        // server answered 503 rebuilding

export interface SaveQueue {
  /** call from Excalidraw onChange; cheap, only schedules work */
  observe(elements: readonly ExcalidrawElement[]): void;
  /** send now, e.g. on pagehide; resolves when this attempt settles */
  flushNow(opts?: { keepalive?: boolean }): Promise<void>;
  hasUnsaved(): boolean;
  state(): SaveQueueState;
  subscribe(fn: (s: SaveQueueState) => void): () => void;
  dispose(): void;
}
export function createSaveQueue(opts: {
  /** elements as loaded from the server; their versions count as already saved */
  initial: readonly ExcalidrawElement[];
  save: (batch: SaveBatch, opts: { keepalive: boolean }) => Promise<SaveResult>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  debounceMs?: number;      // default 800
  maxBatch?: number;        // default 500
}): SaveQueue;
```

- 判斷規則：
  - 以 Excalidraw 元素的 `version` 判斷是否已存：記住每個 id 最後存成功的 version。
  - `isDeleted` 且曾存過 → `deletes`；`isDeleted` 但從沒存過 → 忽略。
  - 其他元素的 version 不同 → `upserts`（含「刪除後又還原」的元素）。
  - `observe` 只保留最新的元素陣列並重設 debounce 計時器，計時器到期才計算差異。
- 送出規則：
  - 同一時間最多一個請求；請求進行中又有變更，完成後立即排下一次。
  - 超過 `maxBatch` 筆時分多個請求依序送出。
- 錯誤處理：
  - 失敗以 `min(1000 * 2^(n-1), 30_000)` 重試。
  - `ApiError` 503 + `code === "rebuilding"` → 狀態 `readonly`，每 30 秒再試一次。
  - 409 `element_in_other_space` → 把那個 id 移出本次批次再送，並在 `error` 訊息中說明。

- [ ] **Step 1: 寫失敗的測試**（用假的 `setTimer`：記錄排程，由測試手動執行）

```ts
it("debounces bursts into one save with only changed elements", async () => {
  const q = makeQueue([el("a", 1), el("b", 1)]);
  q.observe([el("a", 2), el("b", 1)]);
  q.observe([el("a", 3), el("b", 1)]);
  expect(saves).toHaveLength(0);
  await timers.runAll();
  expect(saves).toEqual([{ upserts: [toInput(el("a", 3))], deletes: [] }]);
  expect(q.state()).toMatchObject({ status: "saved" });
});
it("sends deletes only for elements the server has", async () => {
  const q = makeQueue([el("a", 1)]);
  q.observe([{ ...el("a", 2), isDeleted: true }, { ...el("new", 1), isDeleted: true }]);
  await timers.runAll();
  expect(saves[0]).toEqual({ upserts: [], deletes: ["a"] });
});
it("restores an element deleted and undone before saving", async () => {
  const q = makeQueue([el("a", 1)]);
  q.observe([{ ...el("a", 2), isDeleted: true }]);
  q.observe([el("a", 3)]);
  await timers.runAll();
  expect(saves[0]).toEqual({ upserts: [toInput(el("a", 3))], deletes: [] });
});
it("retries with backoff after failures and loses nothing", async () => {
  failNext(2, new ApiError(0, "network", null));
  const q = makeQueue([el("a", 1)]);
  q.observe([el("a", 2)]);
  await timers.runAll();
  expect(q.state()).toMatchObject({ status: "error", dirty: 1, retryInMs: 1000 });
  q.observe([el("a", 3)]);               // a newer edit while waiting
  await timers.runAll();                  // second failure, then success
  expect(saves.at(-1)).toEqual({ upserts: [toInput(el("a", 3))], deletes: [] });
  expect(q.hasUnsaved()).toBe(false);
});
it("goes read-only while the server is rebuilding", async () => {
  failNext(1, new ApiError(503, "rebuilding", { error: "rebuilding" }));
  const q = makeQueue([el("a", 1)]);
  q.observe([el("a", 2)]);
  await timers.runAll({ maxRuns: 1 });
  expect(q.state()).toMatchObject({ status: "readonly", dirty: 1 });
});
it("flushNow sends immediately with keepalive", async () => {
  const q = makeQueue([el("a", 1)]);
  q.observe([el("a", 2)]);
  await q.flushNow({ keepalive: true });
  expect(saveOpts[0]).toEqual({ keepalive: true });
  expect(q.hasUnsaved()).toBe(false);
});
it("splits large changes into batches of 500", async () => {
  const q = makeQueue([]);
  q.observe(Array.from({ length: 1200 }, (_, i) => el(`e${i}`, 1)));
  await timers.runAll();
  expect(saves.map(s => s.upserts.length)).toEqual([500, 500, 200]);
});
it("never runs two saves at once", async () => { /* save 回傳手動控制的 promise；請求中再 observe → 不會發第二個請求，直到第一個 resolve */ });
```

（`el(id, version)` 產生最小的 Excalidraw shape 元素；`makeQueue`、`failNext`、`saves`、`saveOpts`、`timers` 為測試檔內的 helper。）

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作 `createSaveQueue`**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): debounced, retrying save queue`

### Task 4: Markdown 渲染、提及節點與編輯器擴充

**Files:**
- Create: `web/src/cards/mention-link.ts`, `web/src/cards/markdown.ts`
- Test: `web/test/markdown.test.ts`

**Interfaces:**
- Produces：
  - `MentionLink`：TipTap inline atom node，名稱 `mentionLink`，attrs `{ id, label }`。
    - markdown tokenizer 比對 `^\[\[([A-Za-z0-9_-]+)\|([^\]]*)\]\]`，輸出時寫回 `[[id|label]]`。
    - HTML 為 `<a class="mention" data-mention="<id>">label</a>`。
    - 寫法照下方範例（已在 scratchpad 用 3.32 驗證過）。
  - `editorExtensions(): Extensions` — `[StarterKit, Markdown, MentionLink]`
  - `renderMarkdown(md: string): string` — 先把提及換成 `<a class="mention" data-mention>`（label 要做 HTML escape），再用 `marked` 轉 HTML，最後 `DOMPurify.sanitize`（允許 `data-mention` 屬性）。
  - `renderSticky(text: string): string` — 純文字：HTML escape、換行轉 `<br>`、提及轉連結。
  - `roundTripMarkdown(md: string): string` — 用 headless `Editor` 載入再 `getMarkdown()`（測試與除錯用）。

```ts
export const MentionLink = Node.create({
  name: "mentionLink", inline: true, group: "inline", atom: true,
  addAttributes: () => ({ id: { default: "" }, label: { default: "" } }),
  parseHTML: () => [{ tag: "a[data-mention]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.mention, label: (el as HTMLElement).textContent }) }],
  renderHTML: ({ node }) => ["a", { class: "mention", "data-mention": node.attrs.id }, node.attrs.label],
  markdownTokenizer: {
    name: "mentionLink", level: "inline",
    start: (src: string) => src.indexOf("[["),
    tokenize: (src: string) => {
      const m = /^\[\[([A-Za-z0-9_-]+)\|([^\]]*)\]\]/.exec(src);
      return m ? { type: "mentionLink", raw: m[0], id: m[1], label: m[2] } : undefined;
    },
  },
  parseMarkdown: (token: any) => ({ type: "mentionLink", attrs: { id: token.id, label: token.label } }),
  renderMarkdown: (node: any) => `[[${node.attrs.id}|${node.attrs.label}]]`,
});
```

- [ ] **Step 1: 寫失敗的測試**

```ts
const SAME = [
  "# 標題\n\n內文 **粗體** 與 *斜體*。",
  "## 小節\n\n- 項目一\n- 項目二\n  - 巢狀",
  "1. 第一\n2. 第二",
  "延伸閱讀：[[card-123|另一張卡片]] 和 [[x_Y-9|標籤]]",
  "- 項目 [[b2|x]]",
  "> 引用一段話",
  "`inline code` 和\n\n```js\nconst a = 1;\n```",
  "[連結](https://example.com)",
  "第一段\n\n第二段",
];
it.each(SAME)("round-trips %j unchanged", (md) => { expect(roundTripMarkdown(md)).toBe(md); });
it("renders mentions as links and strips scripts", () => {
  const html = renderMarkdown("看 [[c1|<b>卡片</b>]] <script>alert(1)</script><img src=x onerror=alert(1)>");
  expect(html).toContain('data-mention="c1"');
  expect(html).toContain("&lt;b&gt;卡片&lt;/b&gt;");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("onerror");
});
it("renders sticky text as plain text with line breaks", () => {
  expect(renderSticky("第一行\n<i>第二行</i> [[a|A]]")).toBe('第一行<br>&lt;i&gt;第二行&lt;/i&gt; <a class="mention" data-mention="a">A</a>');
});
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): markdown rendering and mention-preserving editor extensions`

### Task 5: 卡片元件

**Files:**
- Create: `web/src/cards/card-store.ts`, `web/src/cards/CardView.tsx`, `web/src/cards/StickyEditor.tsx`, `web/src/cards/MarkdownEditor.tsx`
- Modify: `web/src/styles.css`（卡片樣式，沿用 spike 的 `.card` 樣式）
- Test: `web/test/cards.test.tsx`

**Interfaces:**
- Consumes: Task 2 `CardData`、Task 4 渲染與擴充
- Produces：

```ts
// card-store.ts
export const editingCard: { get(): string | null; set(id: string | null): void; subscribe(fn: () => void): () => void };
export function useEditingCard(): string | null;   // useSyncExternalStore

// CardView.tsx — memo: re-renders only when id, data.text, data.kind, color or readOnly change
export const CardView: React.MemoExoticComponent<(props: {
  id: string; data: CardData; color: string; readOnly: boolean;
  onCommit: (id: string, text: string) => void;
  onMention: (targetId: string) => void;
}) => JSX.Element>;

// StickyEditor.tsx: <textarea> autofocus, value = text
// MarkdownEditor.tsx: TipTap editor (editorExtensions()), content = markdown, autofocus "end"
// Both: commit on pointerdown outside the card (capture phase) and on Escape; keydown/keyup stopPropagation
export function StickyEditor(props: { initialText: string; onCommit: (text: string) => void }): JSX.Element;
export function MarkdownEditor(props: { initialMarkdown: string; onCommit: (markdown: string) => void }): JSX.Element;
```

- `CardView`：
  - 編輯中（`useEditingCard() === id` 且非 readOnly）→ 依 kind 顯示對應編輯器。
  - 否則顯示 `renderSticky` / `renderMarkdown` 的靜態 HTML。卡片內容可在卡片內捲動，滾輪事件只在內容可捲動時 `stopPropagation`。
  - 點擊 `.mention` → `onMention(data-mention)`。
- 編輯器 commit 後由 `CardView` 呼叫 `editingCard.set(null)` 與 `onCommit(id, text)`。內容沒變時不呼叫 `onCommit`，避免產生多餘的版本與存檔。

- [ ] **Step 1: 寫失敗的測試**（`@testing-library/react`）

```ts
it("shows sticky text and switches to an editor when editing", async () => {
  const onCommit = vi.fn();
  render(<CardView id="c1" data={{ kind: "sticky", text: "重點" }} color="#fff3a3" readOnly={false} onCommit={onCommit} onMention={() => {}} />);
  expect(screen.getByText("重點")).toBeTruthy();
  act(() => editingCard.set("c1"));
  const box = screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "新重點" } });
  fireEvent.keyDown(box, { key: "Escape" });
  expect(onCommit).toHaveBeenCalledWith("c1", "新重點");
  expect(editingCard.get()).toBeNull();
});
it("does not commit when nothing changed", () => { /* 進入編輯後直接 Escape → onCommit 未被呼叫 */ });
it("never opens an editor when read-only", () => { /* readOnly → set("c1") 後仍無 textbox */ });
it("reports mention clicks", () => { /* 點 [[t9|目標]] 產生的連結 → onMention("t9") */ });
it("keeps keyboard events away from the canvas", () => { /* 外層監聽 keydown，在 textarea 按 Delete → 外層沒收到 */ });
it("commits markdown edits as markdown with mentions intact", async () => {
  // MarkdownEditor：initialMarkdown "[[a1|甲]] 原文"，在 editor 尾端輸入「 新增」後點擊外部
  // → onCommit 收到 "[[a1|甲]] 原文 新增"
});
```

- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test -w web && npm run typecheck -w web`
- [ ] **Step 5: Commit** — `feat(web): card view and editors`

### Task 6: App 外殼、登入、space 管理與 e2e harness

**Files:**
- Create: `web/src/auth/auth.tsx`, `web/src/pages/LoginPage.tsx`, `web/src/pages/SpacesPage.tsx`, `web/src/pages/NotFoundPage.tsx`, `web/src/styles.css`
- Modify: `web/src/App.tsx`, `web/src/main.tsx`
- Create: `web/e2e/harness.ts`, `web/e2e/run.ts`, `web/e2e/scenarios/spaces.ts`, `web/README.md`

**Interfaces:**
- Produces：
  - 路由（wouter）：`/` → SpacesPage、`/login` → LoginPage、`/s/:spaceId` → CanvasPage（Task 7 實作，本 task 先用佔位）、其他 → NotFoundPage。
  - `AuthProvider` 啟動時呼叫 `api.me()`。`useAuth(): { owner: boolean; loading: boolean; login(pw): Promise<void>; logout(): Promise<void> }`。
  - LoginPage：
    - 密碼欄位加「登入」按鈕，成功後導向 `/`。
    - 401 顯示「密碼錯誤」；429 顯示「嘗試太多次，請一分鐘後再試」。
  - SpacesPage：
    - 所有人都看得到列表（名稱、公開標示），點名稱進入 `/s/:id`。
    - 擁有者另外有：「新增 space」、改名（inline 編輯）、公開/隱藏切換、刪除（`window.confirm("確定刪除「<名稱>」？裡面的卡片會一起刪除。")`）、右上角「登出」。
    - 訪客另外有：右上角「登入」連結。
    - 列表為空時，擁有者看到「還沒有 space，建立第一個吧」，訪客看到「目前沒有公開的內容」。
  - e2e harness（`harness.ts`）：

```ts
export interface Harness {
  baseUrl: string; apiUrl: string; password: string;
  browser: Browser;
  newPage(opts?: { loggedIn?: boolean }): Promise<Page>;
  api(path: string, init?: RequestInit): Promise<Response>;   // as the owner
  close(): Promise<void>;
}
export async function startHarness(): Promise<Harness>;
```

  - `startHarness` 的步驟：
    1. 用 `vite build` 建置。
    2. 在暫存目錄啟動後端：`tsx server/src/main.ts`，環境變數 `OWNER_PASSWORD=e2e-password-123`、隨機 `SESSION_SECRET`、`COOKIE_SECURE=false`、暫存 `DB_PATH`、隨機 `PORT`、`NOTION_TOKEN=""`、`NOTION_PARENT_PAGE_ID=""`。環境變數優先於 `.env`，這樣 e2e 不會連到使用者的 Notion。
    3. 啟動 `vite preview`（隨機 port，`API_TARGET` 指向後端）。
    4. 用 `CHROME_PATH`（預設 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`）啟動 headless Chrome。
    5. `close` 時結束全部子程序並刪除暫存目錄。
  - `run.ts`：依序執行 `scenarios/*.ts` 的 `export async function run(h: Harness)`。每個情境印 `PASS <name>` / `FAIL <name>: <error>`，任一失敗則以 exit code 1 結束。可用 `npm run e2e -w web -- <scenario>` 只跑單一情境。

- [ ] **Step 1: 寫 e2e 情境 `web/e2e/scenarios/spaces.ts`（先寫，作為失敗的測試）**

  1. 訪客打開 `/` → 看到「目前沒有公開的內容」與「登入」。
  2. 錯誤密碼 → 「密碼錯誤」。
  3. 正確密碼 → 回到 `/`，看到「還沒有 space，建立第一個吧」。
  4. 建立「測試書」 → 列表出現，標示為隱藏。
  5. 改名為「測試書 2」，重新整理後仍是新名稱。
  6. 切換為公開 → 另開一個未登入的 page，看得到「測試書 2」。
  7. 刪除並確認（`page.on("dialog", d => d.accept())`）→ 列表消失。
  8. 打開 `/nope/xyz` → 顯示 NotFoundPage 的「找不到這個頁面」。

- [ ] **Step 2: 實作 harness 與 run.ts，執行並確認情境失敗** — Run: `npm run e2e -w web -- spaces`；Expected: `FAIL spaces`（頁面尚未實作）
- [ ] **Step 3: 實作 auth、各頁面與 README（含上面「開發方式」）**
- [ ] **Step 4: 執行，確認通過** — Run: `npm run e2e -w web -- spaces && npm test && npm run typecheck -w web`；Expected: `PASS spaces`，其餘全部 PASS
- [ ] **Step 5: Commit** — `feat(web): app shell, login, space management and e2e harness`

### Task 7: 畫布頁面

**Files:**
- Create: `web/src/pages/CanvasPage.tsx`, `web/src/canvas/CanvasToolbar.tsx`
- Modify: `web/src/App.tsx`, `web/src/styles.css`
- Create: `web/e2e/scenarios/canvas.ts`

**Interfaces:**
- Consumes: Task 1–6
- Produces（CanvasPage 行為）：
  - **載入**：
    - `api.getElements(spaceId)` → `sortForScene(records.map(fromRecord))` → `initialData: { elements, appState: { viewBackgroundColor: "#ffffff" }, scrollToContent: true }`。
    - 404 → 顯示「找不到這個 space」與回到列表的連結。
    - 載入中顯示「載入中…」。
  - **Excalidraw props**：
    - `langCode="zh-TW"`
    - `validateEmbeddable={(link) => link.startsWith(CARD_LINK_PREFIX)}`
    - `renderEmbeddable`：引用不變的 callback，對卡片回傳 `<CardView>`
    - `UIOptions={{ tools: { image: false }, canvasActions: { loadScene: false, saveToActiveFile: false, clearCanvas: false } }}`
    - `viewModeEnabled={!owner || saveState.status === "readonly"}`
  - **CardView 接線**：
    - `color` = 元素的 `backgroundColor`；`readOnly` = 檢視模式。
    - `onCommit` → `updateScene`，以 `newElementWith(el, { customData: { kind, text } })` 更新該元素，並帶 `captureUpdate: CaptureUpdateAction.IMMEDIATELY`（可 undo）。
    - `onMention` → `scrollToContent(target, { fitToContent: true, animate: true })`；目標不在此 space 時暫不處理（P5）。
  - **雙擊**：在外層 capture 階段攔截。計算場景座標、由上而下找到命中的卡片 → 設定 `activeEmbeddable: { element, state: "active" }` 與選取 → `editingCard.set(id)`，並 `stopPropagation`（P1 驗證過）。
  - **連結彈窗**：`onChange` 時，若選取的元素全是卡片，在外層加上 class `ts-card-selected`，CSS 讓 `.ts-card-selected .excalidraw-hyperlinkContainer { display: none }`。
  - **存檔**：
    - `onChange` → `saveQueue.observe(elements)`。
    - `pagehide`，以及 `visibilitychange` 變成 `hidden` 時 → `saveQueue.flushNow({ keepalive: true })`。
    - `beforeunload` 時若 `saveQueue.hasUnsaved()` → `preventDefault()`。
    - 離開路由時（unmount）→ `flushNow()` 再 `dispose()`。
  - **CanvasToolbar**（擁有者、非唯讀才顯示，放在 Excalidraw 的 `renderTopRightUI`）：
    - 「＋便利貼」「＋文字卡」：在目前視窗中心 `newCard(...)`，加到 scene 並選取，立即 `editingCard.set(id)`。
    - 選取的元素中有便利貼時，顯示 `STICKY_COLORS` 色塊，點擊後更新那些便利貼的 `backgroundColor`。
    - 「← 所有 space」回到列表。
  - **頂部**：space 名稱與 `SaveStatusBadge`（Task 8；本 task 先放顯示 `saveQueue.state().status` 的簡單文字）。

- [ ] **Step 1: 寫 e2e 情境 `web/e2e/scenarios/canvas.ts`**

  每個子情境用 harness 的 owner API 建立獨立的 space：
  1. **便利貼存檔**：按「＋便利貼」→ 輸入「第一張便利貼」→ Escape → 等狀態變成已存 → 重新整理 → 卡片顯示「第一張便利貼」。用 owner API 讀回，`text` 相同，`data.customData` 為 `{ kind: "sticky" }`。
  2. **文字卡與提及**：先用 API 存入 markdown 卡片 `"# 標題\n\n參考 [[x1|別張]]"` → 開啟畫布 → 雙擊卡片 → 在尾端輸入「 補充」→ 點擊空白處 → 等待存檔 → API 讀回的 `text` 為 `"# 標題\n\n參考 [[x1|別張]] 補充"`。
  3. **雙擊直接編輯**：已有其他卡片處於啟用狀態時，雙擊另一張卡片仍會出現編輯器。
  4. **連結彈窗**：單擊選取卡片後，`.excalidraw-hyperlinkContainer` 不可見。
  5. **刪除**：選取卡片按 Delete → 存檔後 API 讀不到該卡片；再按 ⌘Z → 存檔後又讀得到。
  6. **關閉分頁**：輸入文字後 200ms 內 `page.close({ runBeforeUnload: false })` → 用 API 讀回，有剛輸入的文字（keepalive）。
  7. **離開確認**：輸入文字後立刻 `page.goto("about:blank")` → 出現 `beforeunload` dialog（`page.on("dialog")` 收到 type `beforeunload`）。
  8. **訪客**：
     - 公開 space → 畫布為檢視模式，雙擊卡片不出現編輯器，沒有工具列按鈕。
     - 隱藏 space 與不存在的 id → 「找不到這個 space」。
  9. **框與箭頭**：用 API 存入一個框與一條綁定兩張卡片的箭頭 → 開啟 → 拖動其中一張卡片 → 存檔後 API 讀回的箭頭 `data.points` 已改變。

- [ ] **Step 2: 執行，確認失敗** — Run: `npm run e2e -w web -- canvas`；Expected: `FAIL canvas`
- [ ] **Step 3: 實作 CanvasPage 與 CanvasToolbar**
- [ ] **Step 4: 執行，確認通過** — Run: `npm run e2e -w web && npm test && npm run typecheck -w web`；Expected: `PASS spaces`、`PASS canvas`，其餘全部 PASS
- [ ] **Step 5: Commit** — `feat(web): canvas page with cards, autosave and visitor view`

### Task 8: 存檔與同步狀態顯示

**Files:**
- Create: `web/src/canvas/save-status.ts`, `web/src/canvas/SaveStatusBadge.tsx`
- Modify: `web/src/pages/CanvasPage.tsx`
- Test: `web/test/save-status.test.ts`

**Interfaces:**
- Consumes: Task 3 `SaveQueueState`、Task 1 `SyncStatus`
- Produces：

```ts
export type Tone = "neutral" | "ok" | "warn" | "error";
export function describeSaveState(q: SaveQueueState, sync: SyncStatus | null): { text: string; tone: Tone; detail?: string };
```

- 對照表（由上往下，第一個符合的生效）：

| 條件 | text | tone |
|---|---|---|
| `q.status === "readonly"` | `Notion 重建中，暫時唯讀` | warn |
| `q.status === "error"` | `未儲存，${秒數} 秒後重試` | error（detail = message） |
| `q.status` 為 `pending` 或 `saving` | `儲存中…` | neutral |
| `sync` 為 null 或 `sync.enabled === false` | `已存到伺服器` | ok |
| `sync.rebuild` 不為 null | `Notion 重建中，暫時唯讀` | warn |
| `sync.failing > 0` | `已存到伺服器，同步到 Notion 失敗` | error（detail = lastError） |
| `sync.pending > 0` | `已存到伺服器，${pending} 筆待同步到 Notion` | neutral |
| 其他 | `已同步到 Notion` | ok |

- `SaveStatusBadge`：
  - 擁有者在畫布頁時，每 5 秒呼叫一次 `api.syncStatus()`；存檔成功後也立即呼叫一次。
  - 訪客不顯示 badge。
  - `detail` 以 `title` 屬性顯示（滑鼠停留看完整錯誤）。

- [ ] **Step 1: 寫失敗的測試**：每一列各一個測試案例（共 8 個），外加「error 秒數取整數秒並向上取整（1500ms → 2 秒）」。
- [ ] **Step 2: 執行，確認失敗**
- [ ] **Step 3: 實作並接到 CanvasPage**
- [ ] **Step 4: 執行，確認通過** — Run: `npm test && npm run typecheck -w web && npm run e2e -w web`
- [ ] **Step 5: Commit** — `feat(web): save and notion sync status badge`

### Task 9: 效能驗收

**Files:**
- Create: `web/e2e/scenarios/perf.ts`
- Create: `docs/superpowers/spikes/2026-10-26-p4-perf-results.md`（量測結果）

**Interfaces:**
- Consumes: harness 的 owner API

- [ ] **Step 1: 寫 `perf.ts`**
  1. 用 owner API 建 space，存入 450 張便利貼與 50 張約 2000 字的 markdown 卡片（格狀排列，沿用 spike `fixture.ts` 的版面規則），加上 20 個框與 100 條箭頭。由 `toInput(newCard(...))` 等 Task 2 的函式產生，分批每次 500 筆存入。
  2. **載入**：記錄 `page.goto` 前的時間，等第一個 `.card` 出現，量差值；同時在頁面內讀 `performance.now()`。
  3. **平移**：在畫布中心以 `page.mouse.wheel(0, 40)` 連續 90 次，每次間隔一個 animation frame。期間在頁面注入 rAF 計數器，算平均 fps 與最慢一幀。
  4. **縮放後平移**：先按 `Shift+1`（Excalidraw 的「縮放到全部內容」），再做一次平移。
  5. **打字**：雙擊一張 markdown 卡片，用 `keyboard.type` 輸入 50 個英文字（間隔 40ms），在頁面內以 `keydown` 的 `timeStamp` 到下一個 rAF 計算延遲。
  6. 三項各跑 3 次取平均。結果印出並寫入 `docs/superpowers/spikes/2026-10-26-p4-perf-results.md`（環境、數字、與 P1 spike 的比較）。
  7. 判定：載入 ≤ 1000ms、兩種平移平均 ≥ 50fps、打字平均 ≤ 50ms，全部通過才 `PASS`。
- [ ] **Step 2: 執行** — Run: `npm run e2e -w web -- perf`；Expected: `PASS perf`
  - 若 FAIL：先用 Chrome DevTools Performance 找出主因並修正（常見：`CardView` 沒被 memo 住、`onChange` 裡做了重工作、`renderEmbeddable` 每次換新函式），修正後重跑。修不到目標就停下來回報使用者，附上數字。
- [ ] **Step 3: 提醒使用者在自己的 Chrome 視窗實際試用**（headless 不含 GPU 合成成本，同 P1）
- [ ] **Step 4: Commit** — `test(web): performance acceptance for 500-element spaces`
