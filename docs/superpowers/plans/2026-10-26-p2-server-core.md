# P2 後端核心 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立 VPS 後端的核心：SQLite 工作副本、space 與元素的讀寫 API、擁有者密碼登入、訪客只能讀公開 space，並在每次寫入時把變更記進同步佇列（outbox），供 P3 推送到 Notion。

**Architecture:** Node.js + TypeScript，HTTP 用 Hono，資料庫用 better-sqlite3（同步 API、單一檔案）。所有資料存取經過 `Store` 介面（spec 5.1.1：方便日後切換真實來源）。寫入在單一 SQLite transaction 內同時更新資料表與 outbox，outbox 以 `(entity_type, entity_id)` 為主鍵，同一實體多次變更自動合併成一筆。

**Tech Stack:** Node 22、npm workspaces、TypeScript 5（`typescript@^5`，不用 7.x）、`hono@^4`、`@hono/node-server@^2`、`better-sqlite3@^13`、`zod@^4`、`vitest@^5`、`tsx@^4`。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`

## Global Constraints

- 存檔成功 = SQLite commit 成功（spec 5.1）。SQLite 必須 `journal_mode=WAL` 且 `synchronous=FULL`，確保回應成功後斷電不會遺失。
- 單一擁有者，密碼來自環境變數 `OWNER_PASSWORD`；不做註冊、不做多帳號（spec 3.5）。
- 隱藏 space 的任何資料都不能經由任何 API 被訪客取得；訪客存取隱藏 space 時回應與「不存在」相同（404），不洩漏其存在。
- 同一元素多次寫入採 last-write-wins（spec 5.1）。
- 元素 id = Excalidraw element id，格式 `^[A-Za-z0-9_-]{1,64}$`。
- 所有刪除都是軟刪除（`deleted = 1`），讓 P3 能把刪除同步到 Notion。
- 時間一律為 Unix 毫秒（`number`），透過注入的 `now()` 取得，測試可控制。
- 所有指令在 repo 根目錄 `<repo 根目錄>` 執行。

## Review Focus

- 訪客用 id 直接讀隱藏 space 的元素 → 404，回應內容與不存在的 space 完全相同。測試在 Task 6。
- 一次存檔中有一個元素格式錯誤 → 整批拒絕（400），任何元素都不會被寫入。測試在 Task 6。
- 存檔時元素 id 已屬於另一個 space → 整批拒絕（409），任何元素都不會被寫入。測試在 Task 3 與 Task 6。
- 連續猜錯密碼 → 同一 IP 一分鐘內第 6 次起回 429，即使密碼正確也一樣。測試在 Task 4 與 Task 5。
- 5 萬字的中文 + emoji markdown 存入後讀出完全相同。測試在 Task 3。

---

## File Structure

```
package.json                     # npm workspaces: shared, server
tsconfig.base.json
.gitignore
shared/package.json              # @think/shared
shared/src/index.ts              # re-export
shared/src/model.ts              # SpaceRecord, ElementRecord, ElementInput, ElementKind, SaveBatch, SaveResult
server/package.json
server/tsconfig.json
server/vitest.config.ts
server/src/config.ts             # Config 型別 + loadConfig()
server/src/db/open.ts            # openDb(): 設定 pragma + migrate
server/src/db/schema.ts          # migrate()
server/src/store/store.ts        # Store 介面、StoreError、OutboxEntry
server/src/store/sqlite-store.ts # createSqliteStore()
server/src/auth/session.ts       # session token 簽發/驗證
server/src/auth/password.ts      # checkPassword()
server/src/auth/rate-limit.ts    # createLoginLimiter()
server/src/http/app.ts           # createApp()
server/src/http/auth-routes.ts
server/src/http/space-routes.ts
server/src/http/element-routes.ts
server/src/http/validation.ts    # zod schema
server/src/main.ts               # 啟動
server/test/*.test.ts
```

---

### Task 1: Workspace 與資料庫初始化

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`
- Create: `shared/package.json`, `shared/src/index.ts`, `shared/src/model.ts`
- Create: `server/package.json`, `server/tsconfig.json`, `server/vitest.config.ts`
- Create: `server/src/db/open.ts`, `server/src/db/schema.ts`
- Test: `server/test/db.test.ts`

**Interfaces:**
- Produces（`shared/src/model.ts`）：

```ts
export const ELEMENT_KINDS = ["sticky", "markdown", "image", "frame", "shape"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

export interface SpaceRecord {
  id: string; name: string; isPublic: boolean; createdAt: number; updatedAt: number;
}
export interface ElementInput {
  id: string; kind: ElementKind;
  text: string;   // 可搜尋文字：便利貼文字 / markdown / 圖片標題 / 框名稱 / 圖形上的文字
  data: unknown;  // 畫布函式庫的原始元素 JSON
}
export interface ElementRecord extends ElementInput {
  spaceId: string; version: number; updatedAt: number;
}
export interface SaveBatch { upserts: ElementInput[]; deletes: string[] }
export interface SaveResult { savedAt: number; versions: Record<string, number> }
```

- Produces（server）：`openDb(path: string): Database.Database`、`migrate(db: Database.Database): void`

- [ ] **Step 1: 初始化 git 與 workspace**

```bash
git init
```

根 `package.json`：`{"name":"think-space","private":true,"type":"module","workspaces":["shared","server"],"scripts":{"test":"npm test -w server"}}`。
`.gitignore`：`node_modules/`、`data/`、`dist/`、`spike/**/node_modules/`、`.env`。
`tsconfig.base.json`：`strict: true`、`target: ES2022`、`module: ESNext`、`moduleResolution: Bundler`、`noUncheckedIndexedAccess: true`。
`shared/package.json`：`{"name":"@think/shared","type":"module","exports":{".":"./src/index.ts"}}`。
`server/package.json`：`"type":"module"`，dependencies `@think/shared: "*"`、`hono`、`@hono/node-server`、`better-sqlite3`、`zod`；devDependencies `typescript@^5`、`vitest`、`tsx`、`@types/better-sqlite3`、`@types/node`；scripts `"test":"vitest run"`、`"dev":"tsx watch src/main.ts"`、`"start":"tsx src/main.ts"`、`"typecheck":"tsc --noEmit"`。

```bash
npm install
```

- [ ] **Step 2: 寫失敗的測試 `server/test/db.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/open";
import { migrate } from "../src/db/schema";

describe("openDb", () => {
  it("creates all tables", () => {
    const db = openDb(":memory:");
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all();
    expect(names).toEqual(expect.arrayContaining(["spaces", "elements", "outbox", "meta"]));
  });

  it("migrate is idempotent and records schema version 1", () => {
    const db = openDb(":memory:");
    expect(() => migrate(db)).not.toThrow();
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe("1");
  });

  it("uses durable pragmas on file databases", () => {
    const db = openDb(join(mkdtempSync(join(tmpdir(), "ts-")), "t.db"));
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("synchronous", { simple: true })).toBe(2); // FULL
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});
```

- [ ] **Step 3: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，找不到 `../src/db/open`

- [ ] **Step 4: 實作 `openDb` 與 `migrate`**

`openDb` 依序設定 `journal_mode = WAL`、`synchronous = FULL`、`foreign_keys = ON`，再呼叫 `migrate`。`migrate` 在一個 transaction 內 `CREATE TABLE IF NOT EXISTS`：

```sql
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, is_public INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS elements (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS elements_by_space ON elements(space_id) WHERE deleted = 0;
CREATE TABLE IF NOT EXISTS outbox (
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, changed_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  PRIMARY KEY (entity_type, entity_id));
INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
```

- [ ] **Step 5: 執行，確認通過**

Run: `npm test`
Expected: 3 tests PASS

- [ ] **Step 6: Commit**

```bash
git add .
git commit -m "chore: scaffold workspace and sqlite schema"
```

### Task 2: Store 介面與 space 操作

**Files:**
- Create: `server/src/store/store.ts`, `server/src/store/sqlite-store.ts`
- Test: `server/test/store-spaces.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `openDb`、`shared` 型別
- Produces（`store.ts`）：

```ts
export interface OutboxEntry {
  entityType: "space" | "element"; entityId: string;
  changedAt: number; attempts: number; lastError: string | null;
}
export type StoreErrorCode = "space_not_found" | "element_in_other_space";
export class StoreError extends Error {
  constructor(public code: StoreErrorCode, public elementId?: string) { super(code); }
}
export interface Store {
  listSpaces(opts: { includeHidden: boolean }): SpaceRecord[];   // created_at DESC，不含已刪除
  getSpace(id: string): SpaceRecord | undefined;                  // 不含已刪除
  createSpace(name: string): SpaceRecord;                         // isPublic 預設 false
  updateSpace(id: string, patch: { name?: string; isPublic?: boolean }): SpaceRecord | undefined;
  deleteSpace(id: string): boolean;                               // 軟刪除；不存在回 false
  listElements(spaceId: string): ElementRecord[];                 // 不含已刪除
  saveElements(spaceId: string, batch: SaveBatch): SaveResult;    // Task 3
  listOutbox(limit: number): OutboxEntry[];                       // changed_at ASC
}
```

- Produces（`sqlite-store.ts`）：`createSqliteStore(db: Database.Database, deps: { now: () => number; newId: () => string }): Store`

- [ ] **Step 1: 寫失敗的測試 `server/test/store-spaces.test.ts`**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../src/db/open";
import { createSqliteStore } from "../src/store/sqlite-store";
import type { Store } from "../src/store/store";

let t: number; let n: number; let store: Store;
beforeEach(() => {
  t = 1000; n = 0;
  store = createSqliteStore(openDb(":memory:"), { now: () => t, newId: () => `s${++n}` });
});

describe("spaces", () => {
  it("creates a hidden space with timestamps", () => {
    expect(store.createSpace("思考的藝術")).toEqual(
      { id: "s1", name: "思考的藝術", isPublic: false, createdAt: 1000, updatedAt: 1000 });
  });

  it("hides hidden spaces from visitors", () => {
    store.createSpace("A");
    expect(store.listSpaces({ includeHidden: false })).toEqual([]);
    expect(store.listSpaces({ includeHidden: true }).map(s => s.id)).toEqual(["s1"]);
  });

  it("lists newest first", () => {
    store.createSpace("A"); t = 2000; store.createSpace("B");
    expect(store.listSpaces({ includeHidden: true }).map(s => s.id)).toEqual(["s2", "s1"]);
  });

  it("updates name and visibility", () => {
    store.createSpace("A"); t = 1500;
    expect(store.updateSpace("s1", { isPublic: true, name: "B" }))
      .toMatchObject({ name: "B", isPublic: true, updatedAt: 1500 });
    expect(store.listSpaces({ includeHidden: false }).map(s => s.id)).toEqual(["s1"]);
    expect(store.updateSpace("nope", { name: "x" })).toBeUndefined();
  });

  it("soft-deletes", () => {
    store.createSpace("A");
    expect(store.deleteSpace("s1")).toBe(true);
    expect(store.getSpace("s1")).toBeUndefined();
    expect(store.listSpaces({ includeHidden: true })).toEqual([]);
    expect(store.deleteSpace("s1")).toBe(false);
  });

  it("merges outbox entries per space", () => {
    store.createSpace("A"); t = 2000; store.updateSpace("s1", { name: "B" }); t = 3000; store.deleteSpace("s1");
    expect(store.listOutbox(10)).toEqual([
      { entityType: "space", entityId: "s1", changedAt: 3000, attempts: 0, lastError: null }]);
  });
});
```

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，找不到 `../src/store/sqlite-store`

- [ ] **Step 3: 實作 `store.ts` 與 `createSqliteStore` 的 space 方法與 `listOutbox`**

每個寫入方法在 `db.transaction` 內同時寫資料表與 outbox。outbox 寫入用 `INSERT ... ON CONFLICT(entity_type, entity_id) DO UPDATE SET changed_at = excluded.changed_at, attempts = 0, last_error = NULL`。`saveElements` 與 `listElements` 先丟 `new Error("not implemented")`。

- [ ] **Step 4: 執行，確認通過**

Run: `npm test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "feat(server): sqlite store for spaces with outbox"
```

### Task 3: 元素存取

**Files:**
- Modify: `server/src/store/sqlite-store.ts`
- Test: `server/test/store-elements.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `Store`、`StoreError`
- Produces: `saveElements`、`listElements` 的實作。規則：
  - 整批在一個 transaction；任何錯誤整批不寫入。
  - space 不存在或已刪除 → `StoreError("space_not_found")`。
  - upsert 的 id 已存在於**其他** space（含已軟刪除的元素）→ `StoreError("element_in_other_space", id)`。
  - 新元素 `version = 1`；既有元素 `version + 1`；已軟刪除的元素被 upsert → 復原（`deleted = 0`）並 `version + 1`。
  - `deletes` 中的 id 屬於此 space 且未刪除 → 軟刪除、`version + 1`；其他情況忽略。
  - 每個實際被寫入的元素寫一筆 outbox（`entity_type = 'element'`）。
  - `data` 以 `JSON.stringify` 存、`JSON.parse` 讀。
  - `SaveResult.versions` 只包含 upsert 的元素。

- [ ] **Step 1: 寫失敗的測試 `server/test/store-elements.test.ts`**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../src/db/open";
import { createSqliteStore } from "../src/store/sqlite-store";
import { StoreError, type Store } from "../src/store/store";
import type { ElementInput } from "@think/shared";

let t: number; let n: number; let store: Store;
const el = (id: string, text = "hi"): ElementInput =>
  ({ id, kind: "sticky", text, data: { x: 1, y: 2, nested: { a: [1, 2] } } });
const ids = (s: string) => store.listElements(s).map(e => e.id).sort();

beforeEach(() => {
  t = 1000; n = 0;
  store = createSqliteStore(openDb(":memory:"), { now: () => t, newId: () => `s${++n}` });
  store.createSpace("A"); store.createSpace("B");
});

describe("saveElements", () => {
  it("creates elements at version 1 and round-trips data", () => {
    expect(store.saveElements("s1", { upserts: [el("e1")], deletes: [] }))
      .toEqual({ savedAt: 1000, versions: { e1: 1 } });
    expect(store.listElements("s1")).toEqual([{
      id: "e1", spaceId: "s1", kind: "sticky", text: "hi",
      data: { x: 1, y: 2, nested: { a: [1, 2] } }, version: 1, updatedAt: 1000 }]);
  });

  it("increments version on update", () => {
    store.saveElements("s1", { upserts: [el("e1")], deletes: [] }); t = 2000;
    expect(store.saveElements("s1", { upserts: [el("e1", "new")], deletes: [] }).versions).toEqual({ e1: 2 });
    expect(store.listElements("s1")[0]).toMatchObject({ text: "new", version: 2, updatedAt: 2000 });
  });

  it("soft-deletes and restores on re-upsert", () => {
    store.saveElements("s1", { upserts: [el("e1")], deletes: [] });
    store.saveElements("s1", { upserts: [], deletes: ["e1", "unknown"] });
    expect(ids("s1")).toEqual([]);
    expect(store.saveElements("s1", { upserts: [el("e1")], deletes: [] }).versions).toEqual({ e1: 3 });
    expect(ids("s1")).toEqual(["e1"]);
  });

  it("rejects an id that belongs to another space and writes nothing", () => {
    store.saveElements("s2", { upserts: [el("taken")], deletes: [] });
    let err: unknown;
    try { store.saveElements("s1", { upserts: [el("fresh"), el("taken")], deletes: [] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(StoreError);
    expect(err).toMatchObject({ code: "element_in_other_space", elementId: "taken" });
    expect(ids("s1")).toEqual([]);
  });

  it("rejects unknown or deleted spaces", () => {
    expect(() => store.saveElements("nope", { upserts: [el("e1")], deletes: [] }))
      .toThrowError(expect.objectContaining({ code: "space_not_found" }));
    store.deleteSpace("s2");
    expect(() => store.saveElements("s2", { upserts: [el("e1")], deletes: [] }))
      .toThrowError(expect.objectContaining({ code: "space_not_found" }));
  });

  it("merges outbox entries per element and ignores no-op deletes", () => {
    store.saveElements("s1", { upserts: [el("e1")], deletes: [] }); t = 2000;
    store.saveElements("s1", { upserts: [el("e1", "x")], deletes: ["ghost"] }); t = 3000;
    store.saveElements("s1", { upserts: [el("e1", "y")], deletes: [] });
    expect(store.listOutbox(10).filter(o => o.entityType === "element"))
      .toEqual([{ entityType: "element", entityId: "e1", changedAt: 3000, attempts: 0, lastError: null }]);
  });

  it("round-trips 50k chars of CJK and emoji exactly", () => {
    const long = ("認知偏誤🧠 **重點** 第一章\n").repeat(2500).slice(0, 50_000);
    store.saveElements("s1", { upserts: [{ id: "md", kind: "markdown", text: long, data: { md: long } }], deletes: [] });
    const got = store.listElements("s1")[0]!;
    expect(got.text).toBe(long);
    expect(got.data).toEqual({ md: long });
  });
});
```

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，`not implemented`

- [ ] **Step 3: 實作 `saveElements` 與 `listElements`**

依 Interfaces 的規則實作。先在 transaction 內一次查出所有 upsert id 現有的 `space_id`，有不符者立即丟 `StoreError`（better-sqlite3 的 transaction 遇例外會自動 rollback）。

- [ ] **Step 4: 執行，確認通過**

Run: `npm test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "feat(server): atomic element saves with versioning and outbox"
```

### Task 4: 驗證元件（session、密碼、登入限速）

**Files:**
- Create: `server/src/auth/session.ts`, `server/src/auth/password.ts`, `server/src/auth/rate-limit.ts`
- Test: `server/test/auth.test.ts`

**Interfaces:**
- Produces:
  - `createSessionToken(secret: string, nowMs: number, ttlMs: number): string` — 格式 `<expiresAt>.<base64url(HMAC-SHA256(secret, String(expiresAt)))>`
  - `verifySessionToken(token: string | undefined, secret: string, nowMs: number): boolean` — 用 `timingSafeEqual` 比對簽章
  - `SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000`
  - `checkPassword(input: string, expected: string): boolean` — 對兩者取 SHA-256 後 `timingSafeEqual`（長度不同也不會提早回傳）
  - `createLoginLimiter(opts: { maxFailures: number; windowMs: number; now: () => number }): LoginLimiter`，`LoginLimiter = { isBlocked(key: string): boolean; recordFailure(key: string): void; reset(key: string): void }` — 以第一次失敗的時間為視窗起點，視窗過後自動清除

- [ ] **Step 1: 寫失敗的測試 `server/test/auth.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createSessionToken, verifySessionToken, SESSION_TTL_MS } from "../src/auth/session";
import { checkPassword } from "../src/auth/password";
import { createLoginLimiter } from "../src/auth/rate-limit";

const S = "x".repeat(32);

describe("session token", () => {
  it("verifies before expiry and rejects after", () => {
    const tok = createSessionToken(S, 0, 1000);
    expect(verifySessionToken(tok, S, 999)).toBe(true);
    expect(verifySessionToken(tok, S, 1000)).toBe(false);
  });
  it("rejects tampering, wrong secret and malformed input", () => {
    const tok = createSessionToken(S, 0, 1000);
    const [exp, sig] = tok.split(".");
    expect(verifySessionToken(`${Number(exp) + 1}.${sig}`, S, 0)).toBe(false);
    expect(verifySessionToken(tok, "y".repeat(32), 0)).toBe(false);
    for (const bad of [undefined, "", "abc", "1.2.3", ".", "NaN.abc"]) {
      expect(verifySessionToken(bad, S, 0)).toBe(false);
    }
  });
  it("defaults to 30 days", () => { expect(SESSION_TTL_MS).toBe(2_592_000_000); });
});

describe("checkPassword", () => {
  it("matches only the exact password", () => {
    expect(checkPassword("correct horse", "correct horse")).toBe(true);
    expect(checkPassword("correct hors", "correct horse")).toBe(false);
    expect(checkPassword("", "correct horse")).toBe(false);
  });
});

describe("login limiter", () => {
  it("blocks after 5 failures within a minute and recovers after the window", () => {
    let t = 0;
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 4; i++) l.recordFailure("ip");
    expect(l.isBlocked("ip")).toBe(false);
    l.recordFailure("ip");
    expect(l.isBlocked("ip")).toBe(true);
    expect(l.isBlocked("other")).toBe(false);
    t = 60_000;
    expect(l.isBlocked("ip")).toBe(false);
  });
  it("reset clears failures", () => {
    const l = createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now: () => 0 });
    for (let i = 0; i < 5; i++) l.recordFailure("ip");
    l.reset("ip");
    expect(l.isBlocked("ip")).toBe(false);
  });
});
```

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，找不到 `../src/auth/session`

- [ ] **Step 3: 實作三個模組**（使用 `node:crypto` 的 `createHmac`、`createHash`、`timingSafeEqual`）

- [ ] **Step 4: 執行，確認通過**

Run: `npm test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "feat(server): session tokens, password check and login limiter"
```

### Task 5: HTTP app、登入與 space API

**Files:**
- Create: `server/src/config.ts`（本 task 只放 `Config` 型別）
- Create: `server/src/http/app.ts`, `server/src/http/auth-routes.ts`, `server/src/http/space-routes.ts`, `server/src/http/validation.ts`
- Test: `server/test/http-auth-spaces.test.ts`, `server/test/helpers.ts`

**Interfaces:**
- Consumes: Task 2–4
- Produces:

```ts
// config.ts
export interface Config {
  port: number; dbPath: string; ownerPassword: string; sessionSecret: string; cookieSecure: boolean;
}
// app.ts
export interface AppDeps { store: Store; config: Config; now: () => number }
export function createApp(deps: AppDeps): Hono;
```

- API（所有錯誤回應都是 `{ "error": "<code>" }`）：

| Method & path | 權限 | 成功 | 失敗 |
|---|---|---|---|
| `POST /api/auth/login` `{password}` | 任何人 | 204，設定 cookie | 401 `invalid_password`；429 `too_many_attempts` |
| `POST /api/auth/logout` | 任何人 | 204，清除 cookie | — |
| `GET /api/auth/me` | 任何人 | 200 `{owner: boolean}` | — |
| `GET /api/spaces` | 任何人 | 200 `SpaceRecord[]`（訪客只有公開的） | — |
| `POST /api/spaces` `{name}` | 擁有者 | 201 `SpaceRecord` | 401 `unauthorized`；400 `invalid_body` |
| `PATCH /api/spaces/:id` `{name?, isPublic?}` | 擁有者 | 200 `SpaceRecord` | 401；400；404 `not_found` |
| `DELETE /api/spaces/:id` | 擁有者 | 204 | 401；404 |

- Cookie：名稱 `ts_session`，`HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`，`config.cookieSecure` 為 true 時加 `Secure`。
- 登入限速：`createLoginLimiter({ maxFailures: 5, windowMs: 60_000, now })`，key 為 `x-forwarded-for` 的第一個值（後端只在自己的反向代理後面執行），沒有時用 `"unknown"`。被封鎖時**先回 429，不檢查密碼**；登入成功時 `reset`。
- `name`：trim 後 1–200 字元；body 不是合法 JSON 或欄位不符 → 400 `invalid_body`。

- [ ] **Step 1: 寫測試 helper `server/test/helpers.ts`**

```ts
import { openDb } from "../src/db/open";
import { createSqliteStore } from "../src/store/sqlite-store";
import { createApp } from "../src/http/app";

export const PASSWORD = "correct horse battery";
export function makeApp() {
  let n = 0;
  const clock = { t: 1000 };
  const store = createSqliteStore(openDb(":memory:"), { now: () => clock.t, newId: () => `s${++n}` });
  const app = createApp({
    store, now: () => clock.t,
    config: { port: 0, dbPath: ":memory:", ownerPassword: PASSWORD, sessionSecret: "z".repeat(32), cookieSecure: true },
  });
  return { app, store, clock };
}
export async function login(app: ReturnType<typeof makeApp>["app"]): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return res.headers.get("set-cookie")!.split(";")[0]!;
}
export const json = (body: unknown, cookie?: string) => ({
  headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
```

- [ ] **Step 2: 寫失敗的測試 `server/test/http-auth-spaces.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { makeApp, login, json, PASSWORD } from "./helpers";

const attempt = (app: any, password: string, ip = "9.9.9.9") => app.request("/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip },
  body: JSON.stringify({ password }) });

describe("auth", () => {
  it("logs in and sets a secure httpOnly cookie", async () => {
    const { app } = makeApp();
    const res = await attempt(app, PASSWORD);
    expect(res.status).toBe(204);
    const c = res.headers.get("set-cookie")!;
    expect(c).toMatch(/^ts_session=/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=2592000"]) expect(c).toContain(part);
    const me = await app.request("/api/auth/me", { headers: { cookie: c.split(";")[0]! } });
    expect(await me.json()).toEqual({ owner: true });
  });

  it("rejects a wrong password", async () => {
    const { app } = makeApp();
    const res = await attempt(app, "nope");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_password" });
  });

  it("blocks the 6th attempt in a minute even with the right password", async () => {
    const { app, clock } = makeApp();
    for (let i = 0; i < 5; i++) await attempt(app, "nope");
    const blocked = await attempt(app, PASSWORD);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "too_many_attempts" });
    expect((await attempt(app, PASSWORD, "8.8.8.8")).status).toBe(204);
    clock.t += 60_000;
    expect((await attempt(app, PASSWORD)).status).toBe(204);
  });

  it("treats visitors and expired sessions as not owner", async () => {
    const { app, clock } = makeApp();
    expect(await (await app.request("/api/auth/me")).json()).toEqual({ owner: false });
    const cookie = await login(app);
    clock.t += 2_592_000_000;
    expect(await (await app.request("/api/auth/me", { headers: { cookie } })).json()).toEqual({ owner: false });
  });
});

describe("spaces API", () => {
  it("requires login to create, update or delete", async () => {
    const { app, store } = makeApp();
    store.createSpace("A");
    expect((await app.request("/api/spaces", { method: "POST", ...json({ name: "B" }) })).status).toBe(401);
    expect((await app.request("/api/spaces/s1", { method: "PATCH", ...json({ isPublic: true }) })).status).toBe(401);
    expect((await app.request("/api/spaces/s1", { method: "DELETE" })).status).toBe(401);
  });

  it("lets the owner manage spaces and visitors see only public ones", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const created = await app.request("/api/spaces", { method: "POST", ...json({ name: "  書 A  " }, cookie) });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "s1", name: "書 A", isPublic: false });
    expect(await (await app.request("/api/spaces")).json()).toEqual([]);
    await app.request("/api/spaces/s1", { method: "PATCH", ...json({ isPublic: true }, cookie) });
    expect((await (await app.request("/api/spaces")).json()).map((s: any) => s.id)).toEqual(["s1"]);
    expect((await app.request("/api/spaces/s1", { method: "DELETE", headers: { cookie } })).status).toBe(204);
    expect((await app.request("/api/spaces/s1", { method: "DELETE", headers: { cookie } })).status).toBe(404);
  });

  it("validates names", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const body of [{ name: "   " }, { name: "x".repeat(201) }, {}, { name: 3 }]) {
      const res = await app.request("/api/spaces", { method: "POST", ...json(body, cookie) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    const raw = await app.request("/api/spaces", { method: "POST",
      headers: { "content-type": "application/json", cookie }, body: "{not json" });
    expect(raw.status).toBe(400);
  });
});
```

- [ ] **Step 3: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，找不到 `../src/http/app`

- [ ] **Step 4: 實作**

`createApp` 建立 Hono app，加一個 middleware 解析 `ts_session` cookie 並把 `owner: boolean` 放進 context（`c.set("owner", ...)`），再掛上 auth 與 space routes。zod schema 放在 `validation.ts`。

- [ ] **Step 5: 執行，確認通過**

Run: `npm test`
Expected: 全部 PASS

- [ ] **Step 6: Commit**

```bash
git add server
git commit -m "feat(server): auth and spaces http api"
```

### Task 6: 元素 API

**Files:**
- Create: `server/src/http/element-routes.ts`
- Modify: `server/src/http/app.ts`, `server/src/http/validation.ts`
- Test: `server/test/http-elements.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `saveElements`、`StoreError`；Task 5 的 helper
- Produces:

| Method & path | 權限 | 成功 | 失敗 |
|---|---|---|---|
| `GET /api/spaces/:id/elements` | 訪客只能讀公開 space | 200 `{ space: SpaceRecord, elements: ElementRecord[] }` | 404 `not_found`（不存在、已刪除、或訪客讀隱藏 space，三者回應完全相同） |
| `PUT /api/spaces/:id/elements` body `SaveBatch` | 擁有者 | 200 `SaveResult` | 401 `unauthorized`；400 `invalid_body`；404 `not_found`；409 `{error:"element_in_other_space", id}`；413 `payload_too_large` |

- 驗證規則（任一不符 → 400，整批不寫入）：
  - `id` 符合 `^[A-Za-z0-9_-]{1,64}$`；`kind` 屬於 `ELEMENT_KINDS`；`text` 為字串且長度 ≤ 200,000；`data` 存在且 `JSON.stringify(data).length` ≤ 1,000,000。
  - `upserts.length + deletes.length` ≤ 2,000；`deletes` 元素符合 id 格式；`upserts` 內 id 不可重複。
  - request body > 10 MB → 413（Hono `bodyLimit` middleware）。

- [ ] **Step 1: 寫失敗的測試 `server/test/http-elements.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

const sticky = (id: string) => ({ id, kind: "sticky", text: "重點", data: { x: 0 } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.store.createSpace("hidden"); ctx.store.createSpace("public");
  ctx.store.updateSpace("s2", { isPublic: true });
  return { ...ctx, cookie };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });

describe("elements API", () => {
  it("saves and reads back for the owner", async () => {
    const { app, cookie } = await setup();
    const res = await put(app, "s1", { upserts: [sticky("e1")], deletes: [] }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ savedAt: 1000, versions: { e1: 1 } });
    const got = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    expect(got.space.id).toBe("s1");
    expect(got.elements.map((e: any) => e.id)).toEqual(["e1"]);
  });

  it("hides hidden spaces from visitors exactly like missing ones", async () => {
    const { app } = await setup();
    const hidden = await app.request("/api/spaces/s1/elements");
    const missing = await app.request("/api/spaces/zzz/elements");
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await hidden.text()).toBe(await missing.text());
    expect((await app.request("/api/spaces/s2/elements")).status).toBe(200);
  });

  it("rejects visitors writing", async () => {
    const { app } = await setup();
    expect((await put(app, "s2", { upserts: [sticky("e1")], deletes: [] })).status).toBe(401);
  });

  it("rejects the whole batch when one element is invalid", async () => {
    const { app, cookie, store } = await setup();
    const bad = [
      { upserts: [sticky("ok"), { ...sticky("bad id!") }], deletes: [] },
      { upserts: [sticky("ok"), { ...sticky("k"), kind: "video" }], deletes: [] },
      { upserts: [sticky("ok"), { ...sticky("t"), text: "x".repeat(200_001) }], deletes: [] },
      { upserts: [sticky("ok"), { id: "d", kind: "sticky", text: "" }], deletes: [] },
      { upserts: [sticky("ok"), sticky("ok")], deletes: [] },
      { upserts: [sticky("ok")], deletes: ["bad id!"] },
      { upserts: Array.from({ length: 2001 }, (_, i) => sticky(`e${i}`)), deletes: [] },
    ];
    for (const body of bad) {
      const res = await put(app, "s1", body, cookie);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    expect(store.listElements("s1")).toEqual([]);
  });

  it("returns 409 when an id belongs to another space and writes nothing", async () => {
    const { app, cookie, store } = await setup();
    await put(app, "s2", { upserts: [sticky("taken")], deletes: [] }, cookie);
    const res = await put(app, "s1", { upserts: [sticky("fresh"), sticky("taken")], deletes: [] }, cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "element_in_other_space", id: "taken" });
    expect(store.listElements("s1")).toEqual([]);
  });

  it("returns 404 for unknown spaces and 413 for oversized bodies", async () => {
    const { app, cookie } = await setup();
    expect((await put(app, "zzz", { upserts: [sticky("e1")], deletes: [] }, cookie)).status).toBe(404);
    const huge = { upserts: [{ ...sticky("e1"), data: { blob: "x".repeat(11 * 1024 * 1024) } }], deletes: [] };
    const res = await put(app, "s1", huge, cookie);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });
});
```

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，元素路由回 404

- [ ] **Step 3: 實作 `element-routes.ts` 並掛到 `createApp`**

`StoreError("space_not_found")` 轉 404，`StoreError("element_in_other_space")` 轉 409。

- [ ] **Step 4: 執行，確認通過**

Run: `npm test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "feat(server): element read/save api with validation"
```

### Task 7: 設定載入與啟動

**Files:**
- Modify: `server/src/config.ts`
- Create: `server/src/main.ts`, `.env.example`
- Test: `server/test/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: Record<string, string | undefined>): Config`，`class ConfigError extends Error`。規則：
  - `OWNER_PASSWORD` 必填、至少 8 字元。
  - `SESSION_SECRET` 必填、至少 32 字元。
  - `PORT` 預設 `8787`，須為 1–65535 的整數。
  - `DB_PATH` 預設 `./data/think.db`。
  - `COOKIE_SECURE` 預設 `true`，只有字串 `"false"` 時為 `false`。
  - 有多個錯誤時，`ConfigError.message` 一次列出所有錯誤的變數名稱。

- [ ] **Step 1: 寫失敗的測試 `server/test/config.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { loadConfig, ConfigError } from "../src/config";

const ok = { OWNER_PASSWORD: "12345678", SESSION_SECRET: "s".repeat(32) };

describe("loadConfig", () => {
  it("applies defaults", () => {
    expect(loadConfig(ok)).toEqual({ port: 8787, dbPath: "./data/think.db",
      ownerPassword: "12345678", sessionSecret: "s".repeat(32), cookieSecure: true });
  });
  it("reads overrides", () => {
    expect(loadConfig({ ...ok, PORT: "9000", DB_PATH: "/data/x.db", COOKIE_SECURE: "false" }))
      .toMatchObject({ port: 9000, dbPath: "/data/x.db", cookieSecure: false });
  });
  it("lists every problem at once", () => {
    let err: unknown;
    try { loadConfig({ OWNER_PASSWORD: "short", PORT: "abc" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ConfigError);
    for (const name of ["OWNER_PASSWORD", "SESSION_SECRET", "PORT"]) expect((err as Error).message).toContain(name);
  });
});
```

- [ ] **Step 2: 執行，確認失敗**

Run: `npm test`
Expected: FAIL，`loadConfig` 不存在

- [ ] **Step 3: 實作 `loadConfig` 與 `main.ts`**

`main.ts`：`loadConfig(process.env)` → `mkdirSync(dirname(dbPath), { recursive: true })` → `openDb` → `createSqliteStore(db, { now: Date.now, newId: () => crypto.randomUUID() })` → `createApp` → `serve({ fetch: app.fetch, port })`，啟動後印出 `listening on :<port>`。`ConfigError` 時印出訊息並 `process.exit(1)`。
`.env.example` 列出 `OWNER_PASSWORD`、`SESSION_SECRET`、`PORT`、`DB_PATH`、`COOKIE_SECURE`（值留空或範例說明）。

- [ ] **Step 4: 執行，確認通過**

Run: `npm test && npm run typecheck -w server`
Expected: 全部 PASS，typecheck 無錯誤

- [ ] **Step 5: 手動 smoke test**

```bash
OWNER_PASSWORD=devpassword SESSION_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false DB_PATH=./data/dev.db npm start -w server
```

另開終端機：

```bash
curl -s -c /tmp/ts.cookie -X POST localhost:8787/api/auth/login -H 'content-type: application/json' -d '{"password":"devpassword"}' -o /dev/null -w '%{http_code}\n'
curl -s -b /tmp/ts.cookie -X POST localhost:8787/api/spaces -H 'content-type: application/json' -d '{"name":"測試書"}'
curl -s localhost:8787/api/spaces
```

Expected: 第一行 `204`；第二行回傳新 space JSON；第三行 `[]`（新 space 預設隱藏）。停掉伺服器再啟動，用 cookie 呼叫 `GET /api/spaces` 仍看得到「測試書」。

- [ ] **Step 6: Commit**

```bash
git add .
git commit -m "feat(server): config loading and server entrypoint"
```
