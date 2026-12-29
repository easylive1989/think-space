# 測試怎麼跑、怎麼寫

從 `CLAUDE.md` 搬過來的測試細節。指令見 `CLAUDE.md` 的「指令」。

## 單元測試

CI 只有 2 顆 CPU，所以每個 workspace 的 vitest 至少 2 個 worker（`maxWorkers`）；web 是 `pool: "vmThreads"`（一個 worker 一個 jsdom，`window.location` 不能重新定義：離開網站用 `ui/leave-site.ts` 的 `leaveTo`，測試 mock 它）；server 不用 `isolate: false`（解析網頁的 worker thread 會留到下一個測試檔、讓它逾時）。單元測試一定要跑到程式，不能只檢查常數的值（`shared/test/test-rules.test.ts`）。

## e2e

- 需要 Chrome。harness 會依序找 `CHROME_PATH`、macOS 或 Linux 的 Chrome，最後找 Playwright 下載的 Chromium。
- 雲端環境可以先執行 `npx playwright-core install chromium`；缺系統套件時再執行 `npx playwright-core install-deps chromium`，這一步需要 root。
- **好幾個情境同時跑：** 預設一顆 CPU 一個、最多 8 個，`--jobs=1` 改回一次一個（`npm run e2e -w web -- --jobs=1`）。程式檔大的先跑，`perf` 等別的都跑完才單獨跑（`web/e2e/schedule.ts` 的 `ALONE`；新的效能量測情境要加進去）。每個情境是自己的 process，輸出等它跑完才一起印；要邊跑邊看就只跑那一個，或用 `--jobs=1`。情境不能共用固定的 port、檔案或全域狀態。見 [ADR 0123](adr/0123-e2e-side-by-side.md)。
- 每個情境都會用全新的資料庫與伺服器；情境可以 export 自己的 `harness`（例如 `single-owner` 自己開一台伺服器）。
- 情境在 Mac 與 Linux 都要能跑：把游標移到全文開頭、結尾，或選到行首，用 `web/e2e/keys.ts` 的按鍵（`Ctrl+End`、`Shift+Home` 在 macOS 的行為不同）。文章編輯器裡要到結尾時用 `caretToEnd`：編輯器打開後會晚一點才自己放游標（放到結尾），點了別的地方之後只按一次可能被蓋掉。選到行首用 `selectToLineStart`：瀏覽器選好了，編輯器晚一點才讀到，太早按按鈕會套在舊的游標上。
- `clipper` 需要 Playwright 的 Chromium（`npx playwright-core install chromium`）：一般的 Chrome 不再從命令列載入擴充功能。
- 每個情境有自己的資料庫與檔案資料夾（`h.dataDir`、`h.filesDir`，在系統的暫存資料夾裡），跑完就刪；測試不能把東西寫進專案的 `server/data`。
- **CI 也跑 e2e，只回報：** `.github/workflows/e2e.yml` 在每個 PR 與 `main` 的每次 push 分四份同時跑（`--shard=1/4`，每份一次一個情境：`--jobs=1`），不跑 `perf`（`--skip=perf`）。失敗時 PR 上會有紅叉，但不擋合併也不擋部署；截圖與伺服器輸出在那次執行的 artifact（`e2e-failures-N`，留兩週）。合併前照舊要自己跑過全部 e2e。決定見 [ADR 0104](adr/0104-e2e-in-ci.md)。
- 情境失敗時，`web/e2e/failures/<情境>/` 會留下當時還開著的每一頁的截圖（`page-N.png`，網址在 `pages.txt`）與伺服器、vite preview 的輸出（`server.log`、`preview.log`），下次跑同一個情境時清掉；這個資料夾不進 git。情境自己開的瀏覽器（例如 `trial`）和失敗前已經關掉的頁面沒有截圖。
- **e2e 預設減少動態效果：** `h.newPage` 開的瀏覽器都設 `prefers-reduced-motion: reduce`，換頁與浮層直接到終點，點擊不會落在還在動的東西上。要看動畫的情境用 `h.newPage({ motion: true })`（例如 `motion`）；自己開瀏覽器的情境也要帶 `reducedMotion: "reduce"`。見 [ADR 0115](adr/0115-page-transitions.md)。
- **e2e 連不到別的網站：** 瀏覽器（`harness.ts` 的 `chromiumArgs`）與伺服器（`web/e2e/offline.mjs`）都只找得到這台機器，其他名稱一律當作不存在，有沒有網路結果都一樣（情境 `offline` 檢查）。需要別的網站時，情境用 `page.route` 自己回答或在本機開一個；自己開瀏覽器的情境也要帶 `chromiumArgs()`。伺服器被擋下的名稱記在 `server.log`。
- **測試永遠不打到外部服務**：AI（Claude、OpenAI、Cloudflare）、Groq、Google 登入都有假的 server（`web/e2e/fake-*.ts`），由 `ANTHROPIC_BASE_URL`、`OPENAI_BASE_URL`、`CLOUDFLARE_BASE_URL`、`GROQ_BASE_URL`、`GOOGLE_BASE_URL` 指過去；這些變數只在非 production 讀，正式環境設了拒絕啟動。開發、測試、e2e 永遠不碰 R2。抓網頁的 `IMPORT_ALLOW_PRIVATE=true` 只給測試用。

## 架構測試

規範由測試自動檢查，跑在 `npm test` 裡（不用 ESLint；`scripts/arch/imports.ts` 讀 import）。失敗時列出哪個檔案、哪一行、違反哪一條；真的需要破例時加進測試的例外清單並寫明原因。

- `server/test/architecture.test.ts`：`domain/` 只 import `domain/`、`@think/shared`、`node:crypto`；`application/` 只 import `domain/`、`application/`、`@think/shared`、`zod`、`node:crypto`、`node:path`；`infrastructure/` 不 import `http/`、`mcp/` 與組裝；`http/`、`mcp/` 不用 `infrastructure/`；`better-sqlite3` 只在 `db/`、`infrastructure/`、組裝與 `cli/`。
- `shared/test/workspaces.test.ts`：`shared/` 不 import 別的 workspace、不用 `node:` 與 `fractional-indexing` 以外的套件；`web/src`、`cli/src`、`server/src` 不互相 import；`trial/src` 只帶 `shared`、`server`；一律用 `@think/shared`，不用路徑。
- `web/test/bundle-boundaries.test.ts`：每個入口只沿著靜態 import 走，不能碰到不該下載的套件與別種圖的編輯器；該 lazy 的只能用 `import()`。
- `web/test/tsx-rules.test.ts`：inline `style` 不設字型、字級、色碼與 px；`dangerouslySetInnerHTML` 只在先經過 DOMPurify 或跳脫的檔案；沒有 `eval`、`new Function`；只有 icon 的按鈕一定有 `aria-label`。
- `web/test/design-tokens.test.ts`、`web/test/ui-text.test.ts`：見 `CLAUDE.md` 的「樣式」「介面文字」。
- `server/test/unused-files.test.ts` 的「which tables may name a stored file」：資料庫的每張表都要列在 `infrastructure/sqlite/unused-file-repository.ts` 的 `FILE_NAMING_COLUMNS`（可能提到圖片、影片的 id，每天的檢查會掃）或 `NEVER_NAMES_FILES`；新加的表沒歸類就失敗，免得它提到的圖被當成沒用到刪掉。

