# P8 訪客體驗與部署 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 讓訪客（含手機）能順暢、安全地看公開 space，並把 Think Space 用 Docker Compose 部署到使用者的 VPS，網址 `https://think.paul-learning.dev`。

**Architecture:** Node 伺服器在正式環境同時提供 API 與前端靜態檔（hash 檔名長快取、`index.html` 不快取）。伺服器先開始服務 HTTP，Notion 準備好之後才接上同步，收到 SIGTERM 時會等進行中的同步做完才關閉。VPS 上已經有一個共用的 Caddy（`/home/ubuntu/ingress`，外部網路 `edge`，負責 80/443 與 Let's Encrypt）。Think Space 的容器加入 `edge`、不對外開 port，在 Caddy 加一個站台區塊即可。image 在使用者的 Mac（arm64，和 VPS 同架構）上 build，經 ssh 傳到 VPS。

**Tech Stack:** Node 22、Hono 4（`@hono/node-server` 的 `serveStatic`）、better-sqlite3、sharp、Vite 8、React 19、Excalidraw 0.18.1、playwright-core（本機 Chrome）、Docker 29 / Compose v5、Caddy 2（既有）、bash。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`

## Global Constraints

- 介面文字一律繁體中文；新增的使用者可見文字以本計畫寫的字串為準。
- 效能目標不得退步：打開 500 元素 space ≤ 1 秒可互動、平移 60fps（≥ 50 算通過）、打字無感延遲、搜尋 ≤ 300ms；**訪客打開公開 space 的速度與擁有者相同**（spec 4）。
- 隱藏 space 的任何資料（內容、名稱、圖片）不可經由任何 API 被訪客取得；訪客看到的「隱藏」和「不存在」回應必須完全相同（spec 3.5、反目標「隱私外洩」）。
- 手機只要求能看、能搜尋，不要求編輯（spec 2、6）。
- e2e 永遠不碰使用者的 Notion（harness 固定 `NOTION_TOKEN=""`）。
- 秘密（`OWNER_PASSWORD`、`SESSION_SECRET`、`NOTION_TOKEN`）不進 git、不進 image、不印在 log 或對話裡。
- 容器不對外開 port；只透過 `edge` 網路讓既有 Caddy 轉進來。
- 動到 VPS 上別人的東西（共用 Caddyfile、重新載入 Caddy）、第一次部署、DNS 變更，執行時都要先取得使用者同意。
- VPS：`ssh oracle-arm`，Ubuntu 24.04、aarch64、4 核、23GB RAM，Docker 29.7 + Compose v5.5 已安裝；公開 IP `<VPS 的公網 IP>`。
- Excalidraw 維持精確版本 0.18.1；React 由根目錄 `overrides` 固定 19.3.1。

## Review Focus

1. **部署或重啟時剛好在推 Notion**（`docker stop` 送 SIGTERM）：不可重複建立 Notion 頁面、不可遺失 outbox 列；重建中被停掉，下次啟動要能續跑。→ Task 2 的 shutdown 測試。
2. **部署後還開著的舊分頁**：舊的 `index.html` 會 lazy-load 已經不存在的 chunk。資產要回 404（不能回 HTML），而且頁面要自動重新載入一次，不能白畫面。→ Task 1、Task 3 的測試。
3. **手機觸控**：在長文字卡內上下滑要捲動卡片內容；在卡片外滑要平移畫布；點提及要能跳轉。→ Task 3 的 e2e。
4. **訪客透過任何端點拿到隱藏資料**（space 名稱、提及標籤、圖片、搜尋片段、關聯、同步狀態）。→ Task 4 的隱私掃描。
5. **VPS 第一次啟動時 Notion 很慢或失敗**：HTTP 必須立刻可用、health 通過、重建期間唯讀；Notion 準備好之後同步要自動接上。→ Task 2。

---

### Task 1: 伺服器提供前端檔案與 health 端點

**Files:**
- Create: `server/src/http/static-routes.ts`
- Modify: `server/src/http/app.ts`（掛上 health 與靜態路由，靜態路由放在所有 `/api` 路由之後）
- Modify: `server/src/config.ts`（新增選填 `webDist: string | null`，環境變數 `WEB_DIST`）
- Test: `server/test/http-static.test.ts`、`server/test/config.test.ts`

**Interfaces:**
- Produces: `Config.webDist: string | null`；`GET /api/health` → `200 {"ok":true}`，標頭 `Cache-Control: no-store`，不需登入，會實際對 SQLite 做 `SELECT 1`（失敗時回 503 `{"ok":false}`）。
- Produces: `staticRoutes(dir: string): Hono`，供 `createApp` 在 `config.webDist` 有值時掛上。

- [ ] **Step 1: Write the failing tests** (`http-static.test.ts`，在暫存目錄放 `index.html`（內容 `<div id="root"></div>`）與 `assets/app-abc123.js`，以 `webDist` 指向它建 app）

```ts
it("serves hashed assets as immutable", async () => {
  const res = await app.request("/assets/app-abc123.js");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toMatch(/javascript/);
  expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
});
it("answers app routes with index.html that is never cached", async () => {
  for (const path of ["/", "/s/some-space", "/search?q=x", "/login"]) {
    const res = await app.request(path);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<div id="root">');
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
  }
});
it("never answers a missing asset with html, so a stale tab cannot run html as javascript", async () => {
  const res = await app.request("/assets/app-old999.js");
  expect(res.status).toBe(404);
  expect(res.headers.get("content-type") ?? "").not.toMatch(/html/);
});
it("keeps unknown api paths as json 404", async () => {
  const res = await app.request("/api/nope");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "not_found" });
});
it("does not leave the web directory", async () => {
  for (const path of ["/..%2F..%2Fetc%2Fpasswd", "/assets/..%2F..%2Fpackage.json"]) {
    expect((await app.request(path)).status).toBe(404);
  }
});
it("serves no web files when WEB_DIST is not set", async () => {
  expect((await makeApp().app.request("/")).status).toBe(404);
});
it("reports health without a session", async () => {
  const res = await app.request("/api/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(res.headers.get("cache-control")).toBe("no-store");
});
```

`config.test.ts` 加上：`WEB_DIST` 沒設 → `webDist === null`；設成 `/app/web/dist` → 原樣回傳。

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -w server -- http-static config`
Expected: FAIL（`/api/health` 404、`webDist` undefined、`/` 404）

- [ ] **Step 3: Implement** — `staticRoutes` 用 `serveStatic({ root: dir })` 處理 `/assets/*` 並加長快取標頭；其他非 `/api` 的 GET 一律回 `index.html`（啟動時讀一次放記憶體），帶 `no-cache`、`nosniff`、`Referrer-Policy: same-origin`。`/assets/` 底下找不到的檔案回純文字 404。`makeApp` helper 可以傳入 `webDist`。如果目前 `/api` 的 404 不是 `{error:"not_found"}`，就統一成這個格式。

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -w server`
Expected: PASS，全部套件綠燈。

- [ ] **Step 5: Commit** — `feat(server): serve the web build and a health check`

---

### Task 2: 伺服器啟動與關閉的可靠性

**Files:**
- Create: `server/src/boot.ts`
- Modify: `server/src/main.ts`（只剩：讀設定 → `startServer` → 註冊 SIGTERM/SIGINT）
- Modify: `server/src/http/app.ts`（`deps.sync` 改成每次請求時才讀，讓之後能補上）
- Modify: `server/test/fakes/fake-notion.ts`（如果還沒有，加上 `hold(method)`：回傳一個 `release()`，在被呼叫之前，該方法的呼叫會一直卡住）
- Test: `server/test/boot.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `/api/health`。
- Produces:

```ts
export interface RunningServer {
  port: number;                    // 實際監聽的 port（測試用 0）
  notionReady: Promise<void>;      // Notion 設定完成並接上同步後 resolve；沒設定 Notion 時立即 resolve；失敗時 resolve，並記 log
  shutdown(): Promise<void>;       // 停止接新連線 → 停掉排程 → 等進行中的 push/rebuild 做完 → 關閉 DB
}
export function startServer(opts: {
  config: Config;
  createNotionApi?: (token: string) => NotionApi;   // 測試注入 FakeNotion
  log?: (msg: string) => void;
  tickMs?: number;                                  // 預設 1000
}): Promise<RunningServer>;
export function safeInterval(fn: () => Promise<void>, ms: number, log: (msg: string) => void): () => void; // 回傳 stop
```

- [ ] **Step 1: Write the failing tests** (`boot.test.ts`，用暫存目錄的 DB 與 files 目錄)

```ts
it("answers HTTP while Notion setup is still pending", async () => {
  const api = new FakeNotion(); const release = api.hold("listChildDatabases");
  const s = await startServer({ config: cfg({ notion: true }), createNotionApi: () => api, log });
  expect((await fetch(`http://127.0.0.1:${s.port}/api/health`)).status).toBe(200);
  expect((await fetch(`http://127.0.0.1:${s.port}/api/spaces`)).status).toBe(200);
  release(); await s.notionReady; await s.shutdown();
});
it("turns sync on once Notion is ready", async () => {
  // 釋放前 /api/sync/status 的回應和「沒設定 Notion」相同；notionReady 之後回應的是已設定的狀態
});
it("keeps serving when Notion setup fails", async () => {
  // api.failNext("listChildDatabases", ...) → notionReady resolves, log 記一行，health 仍 200
});
it("logs a failing tick instead of crashing", async () => {
  const errors: string[] = []; let calls = 0;
  const stop = safeInterval(async () => { calls++; throw new Error("SQLITE_BUSY"); }, 5, (m) => errors.push(m));
  await sleep(30); stop();
  expect(calls).toBeGreaterThan(1);
  expect(errors[0]).toContain("SQLITE_BUSY");
});
it("waits for an in-flight push before closing the database", async () => {
  // 擁有者存一張便利貼 → 等 worker 在 createPage 卡住（hold）→ 呼叫 shutdown()
  // shutdown 在 release 之前不可 resolve；release 之後 resolve，DB 已關閉，
  // 用同一個 DB 檔重開：outbox 是空的、notion_pages 有這一列（不會重複建立）
});
it("stops accepting connections on shutdown", async () => {
  // shutdown 之後 fetch /api/health 會丟出連線錯誤
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -w server -- boot`
Expected: FAIL（`../src/boot` 不存在）

- [ ] **Step 3: Implement**
  - 把 `main.ts` 的流程移進 `startServer`，順序改成：開 DB → 建 app → `serve()` → 背景跑 Notion 設定（成功後 `deps.sync = …`；如果是全新的 DB，就自動開始重建，規則和現在一樣）。
  - 排程用 `safeInterval`。
  - `shutdown` 依序：關 HTTP server → 停排程 → `await` 正在跑的 `runner.tick()` 與 `runner.idle()` → `db.close()`。
  - `main.ts` 收到 SIGTERM/SIGINT 就呼叫 `shutdown()` 然後 `process.exit(0)`；超過 25 秒還沒關完就 log 並 `exit(1)`。

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -w server && npm run typecheck -w server`
Expected: PASS；typecheck 無錯誤。另外跑 `npm run e2e -w web -- spaces`，確認 harness（會啟動 `src/main.ts`）仍然正常：PASS。

- [ ] **Step 5: Commit** — `fix(server): serve before Notion is ready and shut down without losing a push`

---

### Task 3: 訪客與手機的畫布

**Files:**
- Create: `web/src/lazy-with-reload.ts`
- Modify: `web/src/App.tsx`（`CanvasPage` 改用 `lazyWithReload`）
- Modify: `web/src/pages/CanvasPage.tsx`（訪客不顯示 Excalidraw 主選單；手機一打開就縮放到看得到全部內容）
- Modify: `web/src/cards/CardView.tsx`、`web/src/styles.css`（觸控捲動卡片內容）
- Modify: `web/e2e/harness.ts`（`newPage({ loggedIn, device })`，`device: "phone"` = 375×812、`isMobile`、`hasTouch`、`deviceScaleFactor: 2`）
- Create: `web/e2e/scenarios/visitor.ts`
- Test: `web/test/lazy-with-reload.test.ts`

**Interfaces:**
- Produces: `lazyWithReload<T>(load: () => Promise<{ default: T }>, storage?: Storage, reload?: () => void): LazyExoticComponent<T>`。import 失敗時，如果 `sessionStorage["think.reloadedForChunk"]` 還沒設定，就設定它並 `reload()`；已經設定過就把錯誤往外丟（避免無限重新載入）。成功載入時清掉這個 flag。
- Produces: harness `newPage({ loggedIn?: boolean; device?: "desktop" | "phone" })`。

- [ ] **Step 1: Write the failing unit test** (`lazy-with-reload.test.ts`)

```ts
it("reloads once when a chunk from an older deploy is gone", async () => {
  const reload = vi.fn(); const storage = new MemoryStorage();
  const load = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
  await expect(loadOnce(lazyWithReload(load, storage, reload))).rejects.toBeDefined();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(storage.getItem("think.reloadedForChunk")).toBe("1");
});
it("gives up instead of reloading forever", async () => {
  storage.setItem("think.reloadedForChunk", "1");
  // 同樣失敗 → reload 沒被呼叫，錯誤往外丟
});
it("clears the flag after a successful load", async () => { /* … */ });
```

（`loadOnce` 是測試 helper：render 這個 lazy 元件，等 Suspense 結束。）

- [ ] **Step 2: Write the failing e2e** (`visitor.ts`)。資料：
  - 公開 space「公開的書」：一張便利貼「認知偏誤」(0,0)，一張長文字卡 (260,0)，內容超過 600 字，結尾有一個提及指向隱藏 space 的便利貼、一個提及指向公開的便利貼。
  - 隱藏 space「私人書」。

  斷言：
  1. 桌面訪客：沒有 Excalidraw 主選單按鈕（`.main-menu-trigger` 數量為 0）；擁有者有（數量為 1）。
  2. 手機訪客打開公開 space：兩張卡的 bounding box 都完全在 375×812 的可視範圍內（縮放到看得到全部）。
  3. 手機：在長文字卡內做一次垂直觸控滑動（透過 CDP `Input.dispatchTouchEvent`，寫成 `e2e/touch.ts` helper），卡片內容的 `scrollTop` 變大，而且便利貼的 bounding box 沒有移動（畫布沒被平移）。在空白處做同樣的滑動，便利貼的 bounding box 有移動。
  4. 手機：指向隱藏內容的提及顯示「私人內容」，而且不是連結。點公開提及會讓畫布跳到「認知偏誤」那張卡（卡片出現在可視範圍中央附近）。
  5. 手機：首頁 `/` 與 `/search?q=認知` 沒有水平捲軸（`scrollWidth <= innerWidth`），搜尋結果出現「認知偏誤」。
  6. 舊分頁：先打開 `/`，接著用 `page.route("**/assets/CanvasPage-*.js", r => r.fulfill({ status: 404 }))` 模擬部署後 chunk 消失，再從首頁點進 space：頁面自動重新載入一次（`framenavigated` 計數 +1）；之後解除 route，畫布正常出現，不是白畫面。

- [ ] **Step 3: Run to verify they fail**

Run: `npm test -w web -- lazy-with-reload` → FAIL（模組不存在）；`npm run e2e -w web -- visitor` → FAIL 在斷言 1。
Expected: 兩個都 FAIL，失敗原因是功能還沒做，不是 typo。

- [ ] **Step 4: Implement**
  - 訪客模式下，在 `<Excalidraw>` 裡放一個空的 `<MainMenu />`，並用 CSS 藏掉觸發按鈕（只針對訪客）；擁有者維持原本的選單。
  - 手機定義為 `window.matchMedia("(max-width: 767px)").matches`：Excalidraw API 就緒、而且網址沒有 `focus` 參數時，呼叫 `scrollToContent(所有非刪除元素, { fitToViewport: true, viewportZoomFactor: 0.9 })`，縮放上限 1。
  - 長卡片的觸控捲動：卡片內容區 `touch-action: pan-y; overscroll-behavior: contain`；只有在內容真的超出、還能往該方向捲時，才攔下 pointer/touch 事件不讓畫布收到。這部分依實測調整，並把最後的作法寫成 ruling。

- [ ] **Step 5: Run to verify they pass**

Run: `npm test -w web && npm run e2e -w web -- visitor && npm run e2e -w web -- canvas`
Expected: 全部 PASS（`canvas` 確認擁有者的編輯沒有被影響）。

- [ ] **Step 6: Commit** — `feat(web): visitor and phone viewing`

---

### Task 4: 訪客保證——隱私掃描與載入速度

**Files:**
- Create: `web/e2e/scenarios/privacy.ts`
- Modify: `web/e2e/scenarios/perf.ts`（加入訪客載入量測）
- Modify（只有掃描找到漏洞時）：負責那個端點的 server 路由與它的單元測試

**Interfaces:**
- Consumes: Task 3 的 harness `newPage({ device })`。

- [ ] **Step 1: Write the sweep** (`privacy.ts`)。
  - 隱藏 space 名稱「機密書-ZQX」。裡面每一種內容都帶各自的標記字串：
    - 便利貼「機密便利貼-ZQX1」
    - 文字卡「# 機密標題-ZQX2」
    - 圖片標題「機密圖片-ZQX3」（上傳一張真的圖）
    - 框名稱「機密框-ZQX4」
    - Excalidraw 文字圖形「機密文字-ZQX5」
  - 公開 space：便利貼提及上面每個隱藏元素，再加一個提及指向不存在的 id。
  - 訪客（桌面與手機各一次）依序做：瀏覽 `/`、打開公開 space、打開每個提及、`/search?q=ZQX` 與 `/search?q=機密`。
  - 另外直接用訪客身分打 API：
    - `/api/spaces`
    - `/api/spaces/<hidden>/elements` 與 `/api/spaces/<missing>/elements`
    - `/api/elements/<hiddenEl>/relations` 與 `/api/elements/<missingEl>/relations`
    - `/api/elements/lookup?ids=<hidden…>,<missing>`
    - `/api/elements/search?q=ZQX`
    - `/api/search?q=ZQX`
    - `/api/files/<hiddenFile>/display` 與 `/api/files/<missingFile>/display`
    - `/api/sync/status`
  - 把這個 context 收到的所有回應都存下來（`context.on("response")` 加上直接 API 呼叫的回應）。

  斷言：
  1. 沒有任何回應的 body 含有 `ZQX` 或「機密」。
  2. 每一組「隱藏 vs 不存在」的回應，status 與 body 逐位元相同。
  3. lookup 回應裡，隱藏的 id 是 `{status:"private"}`，不存在的是 `{status:"deleted"}`，兩者都沒有標籤。

- [ ] **Step 2: Add the visitor load measurement to `perf.ts`** — 現有的 500 元素 space 設成公開，用沒登入的 context 量同樣的「載入到可互動」時間。門檻和擁有者相同（≤ 1000ms），並且不可比擁有者慢超過 20%。印出 `perf: visitor load <n> ms`。

- [ ] **Step 3: Run**

Run: `npm run e2e -w web -- privacy && npm run e2e -w web -- perf`
Expected: PASS。這兩個是稽核測試，P2–P7 已經實作了保護，所以第一次跑就通過是預期的；ledger 要記下「稽核測試，第一次即通過」。**如果失敗，那就是隱私或效能的真實 bug**：先在對應的 server 單元測試寫出重現、看它失敗，再修，然後重跑掃描。

- [ ] **Step 4: Commit** — `test(e2e): visitor privacy sweep and visitor load time`

---

### Task 5: Docker image

**Files:**
- Create: `Dockerfile`、`.dockerignore`、`deploy/test-image.sh`
- Modify: `server/package.json`（`tsx` 從 devDependencies 移到 dependencies；新增 script `"serve": "node --import tsx src/main.ts"`）

**Interfaces:**
- Consumes: Task 1 的 `WEB_DIST` 與 `/api/health`；Task 2 的 SIGTERM 處理。
- Produces: image `think-space:<tag>`（linux/arm64）。容器內：
  - 工作目錄 `/app/server`、使用者 `node`
  - `ENV PORT=8787 DB_PATH=/data/think.db FILES_DIR=/data/files WEB_DIST=/app/web/dist`
  - `VOLUME /data`
  - `HEALTHCHECK` 用 `node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`，間隔 15s、啟動寬限 20s
  - `CMD ["node","--import","tsx","src/main.ts"]`

- [ ] **Step 1: Write the check script** (`deploy/test-image.sh`，bash，`set -euo pipefail`)：
  1. `docker build -t think-space:test .`
  2. 用一個暫時的 volume 執行容器：
     - 環境變數：`OWNER_PASSWORD` 與 `SESSION_SECRET` 用隨機值、`COOKIE_SECURE=false`、`NOTION_TOKEN=`
     - port 只綁在 `127.0.0.1` 的隨機 port
  3. 等到 `docker inspect` 回報 health 為 `healthy`（最多 60 秒）。
  4. 檢查：
     - `GET /` 回應含 `<div id="root">`。
     - 登入 → 建立 space → 上傳 `server/test` 裡的測試 JPEG 得到 201，證明 arm64 上 sharp 可用。
     - `GET /api/files/<id>/display` 回應的 content-type 是 `image/webp`。
  5. `time docker stop`：要在 10 秒內結束，而且 `docker inspect` 的 ExitCode 是 0，證明 SIGTERM 有被處理。
  6. 用同一個 volume 再啟動一次：剛建立的 space 還在。
  7. `docker image inspect` 回報的大小 < 600MB。
  8. 清掉容器與 volume。每一項通過就印 `ok: <項目>`，最後印 `IMAGE OK`。

- [ ] **Step 2: Run to verify it fails**

Run: `bash deploy/test-image.sh`
Expected: FAIL，`Dockerfile` 不存在。

- [ ] **Step 3: Write `Dockerfile` and `.dockerignore`**
  - 兩階段，都用 `node:22-bookworm-slim`。
  - build 階段：`npm ci`，然後 `npm run build -w web`。
  - runtime 階段：只裝 `shared` 與 `server` workspace 的正式相依（`npm ci --omit=dev --workspace server --workspace shared`），不要裝 web 的 node_modules。複製 `shared/src`、`server/src`、`server/package.json` 與 build 階段的 `web/dist`。
  - `.dockerignore` 排除 `node_modules`、`**/dist`（build 階段自己產生）、`.env*`、`data`、`.git`、`.superpowers`、`spike`、`docs`。

- [ ] **Step 4: Run to verify it passes**

Run: `bash deploy/test-image.sh`
Expected: 每一項都是 `ok:`，最後一行 `IMAGE OK`。另外跑 `npm test -w server`：PASS（`tsx` 搬位置不影響測試）。

- [ ] **Step 5: Commit** — `build: docker image for the server and web build`

---

### Task 6: Compose、部署腳本與操作手冊

**Files:**
- Create: `deploy/compose.yml`、`deploy/env.example`、`deploy/Caddyfile.think-space`、`deploy/deploy.sh`、`deploy/test-deploy.sh`、`docs/deploy.md`

**Interfaces:**
- Consumes: Task 5 的 image 與 healthcheck。
- Produces: `deploy/deploy.sh [deploy|rollback|status]`。環境變數：
  - `THINK_HOST`（預設 `oracle-arm`）
  - `THINK_DIR`（預設 `/home/ubuntu/think-space`）
  - `THINK_URL`（預設 `https://think.paul-learning.dev`）
  - `DRY_RUN=1`：只印出要執行的指令，不實際執行

- [ ] **Step 1: Write the dry-run check** (`deploy/test-deploy.sh`)。先跑 `bash -n deploy/deploy.sh`；有安裝 `shellcheck` 的話也跑。接著用 `DRY_RUN=1 THINK_HOST=example` 執行，斷言輸出依序包含：
  1. `git status --porcelain`（工作目錄不乾淨就中止）
  2. `docker build --platform linux/arm64 -t think-space:<sha>`
  3. `docker save think-space:<sha> | gzip | ssh example`
  4. 檢查遠端有沒有 `.env`（沒有就中止，並指向 `deploy/env.example`）
  5. 上傳 `compose.yml`
  6. `THINK_TAG=<sha> docker compose up -d`
  7. 等待 healthy
  8. `curl -fsS $THINK_URL/api/health`

  另外斷言輸出裡沒有出現任何 `.env` 的內容，也沒有 `scp .env` 之類的指令。

- [ ] **Step 2: Run to verify it fails**

Run: `bash deploy/test-deploy.sh`
Expected: FAIL，`deploy/deploy.sh` 不存在。

- [ ] **Step 3: Write the files**
  - **`compose.yml`**
    - service 與 `container_name` 都叫 `think-space`
    - `image: think-space:${THINK_TAG:-latest}`
    - `restart: unless-stopped`、`init: true`、`stop_grace_period: 30s`
    - `env_file: .env`
    - volume `think-data:/data`
    - networks：`edge`（external，`name: edge`）
    - 不設 `ports`
    - logging 用 `json-file`，`max-size: 10m`、`max-file: 3`
  - **`env.example`**
    - 列出 `OWNER_PASSWORD`、`SESSION_SECRET`（附上產生方式 `openssl rand -hex 32`）、`NOTION_TOKEN`、`NOTION_PARENT_PAGE_ID`
    - 每項一行中文說明，值留空
  - **`Caddyfile.think-space`**

    ```
    think.paul-learning.dev {
    	encode zstd gzip
    	reverse_proxy think-space:8787
    }
    ```

  - **`deploy.sh`**
    - 依照 Step 1 的順序。
    - 部署前在遠端 `.previous-tag` 記下目前的 tag。
    - 等 healthy 最多 90 秒（第一次重建期間也算 healthy，因為 health 只看 HTTP 與 DB）。
    - 失敗時印出 `docker compose logs --tail 80`，並自動 rollback 到上一個 tag。
    - 成功後遠端只保留最近 3 個 `think-space` image。
    - `rollback` 換回 `.previous-tag`；`status` 印出容器狀態與 `/api/sync/status`。
  - **`docs/deploy.md`**（中文操作手冊）
    1. 第一次設定：DNS、遠端 `.env`（由使用者自己建立，見 Task 7）、Caddy 區塊。
    2. 一般部署：`./deploy/deploy.sh`。
    3. 回滾。
    4. 看 log：`ssh oracle-arm docker logs -f think-space`。
    5. 從 Notion 重建：清掉 volume 後重新啟動，伺服器會自動重建。
    6. **同一個 Notion 只能有一台伺服器在同步**：部署之後，本機開發要把 `.env` 的 `NOTION_TOKEN` 留空，或改用另一個測試用的父頁面。
    7. 登入的速率限制看 `X-Forwarded-For` 的最後一項，這只有在流量經過 Caddy 時才正確，所以容器絕對不要對外開 port。

- [ ] **Step 4: Run to verify it passes**

Run: `bash deploy/test-deploy.sh`
Expected: PASS。另外跑 `docker compose -f deploy/compose.yml config -q`（要先 `touch deploy/.env` 給它一個空檔，跑完刪掉）：沒有錯誤。

- [ ] **Step 5: Commit** — `build: compose file, deploy script and runbook`（`deploy/.env` 加進 `.gitignore`）

---

### Task 7: 第一次部署（每一步都有對外影響，執行時逐步取得使用者同意）

**Files:**
- Modify: `docs/superpowers/plans/2026-10-26-think-space-roadmap.md`（P8 標成完成）
- Modify: `docs/deploy.md`（補上實際部署時發現的事）

- [ ] **Step 1: DNS** — 確認 Cloudflare 上有 `think.paul-learning.dev` 的 A 紀錄指向 `<VPS 的公網 IP>`，設為 DNS only（灰雲，和現有的 Caddy 簽憑證方式一致；寫計畫時已建立，2026-10-26，1.1.1.1 與 8.8.8.8 都解析正確）。

Run: `dig +short think.paul-learning.dev @1.1.1.1`
Expected: `<VPS 的公網 IP>`

- [ ] **Step 2: Notion probe（使用者同意才跑）** — `npm run notion:probe -w server`
Expected: 全部 PASS。它會在使用者的 Notion 父頁面下建立暫時的 database，跑完移到垃圾桶。

- [ ] **Step 3: 遠端 `.env`（使用者自己做）** — 使用者 `ssh oracle-arm`，依照 `deploy/env.example` 建立 `/home/ubuntu/think-space/.env`，權限設 `chmod 600`。執行者只能確認檔案存在、檢查每個欄位都有值（只看長度），不讀取、不顯示內容。

- [ ] **Step 4: 切換前確認本機沒有未同步的變更**

Run: `curl -s localhost:8787/api/sync/status`
Expected: `pending` 為 0（不是 0 就先等它同步完）。之後停掉本機伺服器，把本機 `.env` 的 `NOTION_TOKEN` 清空（依 docs/deploy.md 第 6 點）。

- [ ] **Step 5: 部署**

Run: `./deploy/deploy.sh`
Expected: 容器 healthy。第一次啟動是空的 DB，會自動從 Notion 重建：用 `./deploy/deploy.sh status` 看到重建結束，而且 space 與元素數量和 Step 4 時本機的數量相同。

- [ ] **Step 6: Caddy（動到共用設定，執行時先問使用者）**
  1. 在 `/home/ubuntu/ingress` 依照既有的命名習慣，把 Caddyfile 備份成 `Caddyfile.before-think-space-<YYYYMMDD-HHMMSS>`。
  2. 把 `deploy/Caddyfile.think-space` 附加到 Caddyfile 最後。
  3. `docker exec ingress-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`，驗證成功才執行 `caddy reload`。
  4. 失敗就還原備份再 reload。

Run: `curl -sI https://think.paul-learning.dev/ | head -1`，以及另外四個現有網站各一次 `curl -sI`（rss / api / stock / ro）
Expected: think 回 `HTTP/2 200`；四個現有網站的狀態碼和改設定之前相同。

- [ ] **Step 7: 正式環境驗收（使用者在真的裝置上看）**

  清單：
  - 電腦：登入、新增便利貼、上傳圖片、看到同步狀態轉成已同步。
  - 無痕視窗：只看得到公開 space；開一個隱藏 space 的網址得到「找不到」。
  - 手機：打開公開 space 時看得到全部內容；可以捲動長卡片、點提及、搜尋。

  結果寫進 ledger。

- [ ] **Step 8: Commit** — `docs: P8 deployed`（更新路線圖與 docs/deploy.md）

---

## 執行時的 ruling 預設（計畫已經決定，不用再問）

- 卡片右上角的 ↗ 連結圖示是 Excalidraw 畫在 canvas 上的，要移除就得 patch Excalidraw；點它已經不會有任何動作，所以保留不動。
- 不另外做 SQLite 備份：Notion 是真實來源，Volume 不見了就從 Notion 重建（spec 5.1）。
- 正式環境用 `tsx` 執行 TypeScript，不另外編譯：啟動多 0.2 秒左右，換來和開發完全相同的執行路徑。
- Excalidraw 的手寫字型仍然從 esm.sh CDN 載入（Excalidraw 的預設行為）；目前的效能目標已經達標，自己架字型留到需要時再做。
