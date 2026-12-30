# Think Space

讀進來的東西，在白板上長成想法。

Think Space 是一個自架的閱讀與思考工作區：把文章、RSS、書和網頁剪輯收進來，畫線、做筆記，再放到白板上整理成自己的想法。一個網站只有一個擁有者，所有內容都只有擁有者看得到。

> **English:** Think Space is a self-hosted, single-owner workspace for reading and thinking: an inbox for RSS and saved pages, a Markdown notes tree, a PDF/EPUB library with highlights, and whiteboards (free-form Excalidraw boards, mind maps and causal loop diagrams) that tie them together. Data lives in SQLite and can be backed up continuously to Cloudflare R2. AI features (Claude, OpenAI) use keys kept only in your browser. The UI is available in Traditional Chinese and English. MIT licensed.

- 試用（資料只存在你的瀏覽器）：<https://try.thinkspace.page>
- 介紹：<https://thinkspace.page>

## 功能

- **白板**：一個主題一塊白板。自由白板（以 [Excalidraw](https://excalidraw.com) 為基礎）可以放便利貼、圖片、嵌入的網頁與 YouTube、框與箭頭；另外還有自動排版的**心智圖**與**系統循環圖**（變數之間的 ＋／− 因果連線，自動找出增強與調節迴路）。
- **文件**：像 Obsidian 的資料夾樹，放 markdown 文章與筆記；用 `[[ ]]` 互相提及，看得到「被提到」的地方；有版本歷史。
- **收件匣**：RSS 訂閱、存的網址與剪輯進來的網頁先進收件匣，讀過再「放到文件」，30 天沒處理的自動清掉。想做的事記在這裡的「待辦」。
- **書庫與畫線**：上傳 PDF、EPUB 在網站裡讀；在文章或書裡畫線（四種顏色），畫線可以放上白板變成畫線卡，點了跳回原文。
- **卡片牆**：所有白板的卡片與畫線，依最後修改排。
- **問 AI**：右下角的 ✨，問你自己記過的東西，回答附出處；也能翻譯文章、寫簡介、整理逐字稿，或提議修改文章與白板（你同意了才寫入）。支援 Claude 與 OpenAI，**AI key 只存在你的瀏覽器**，伺服器不存。
- **給 AI agent 用**：
  - [`think` 指令列工具](docs/cli.md)：給 Claude Code、Codex 等 agent 讀寫你的 Think Space，搭配 [`skills/`](skills/) 裡的 Agent Skills。
  - [遠端 MCP server](docs/connector.md)：加進 Claude 或 ChatGPT 當 connector；預設只讀，授權時勾選才能新增與修改，**不能刪除任何東西**。
- **網頁剪輯**：[Chrome 擴充功能](docs/extension.md)，把正在看的網頁（含 YouTube 逐字稿）存進收件匣。
- **匯出**：整個網站匯出成一個 zip。

## 技術

npm workspaces 的 TypeScript monorepo：

| 資料夾 | 內容 |
|---|---|
| `shared/` | 共用的型別與純函式 |
| `server/` | API 伺服器：[Hono](https://hono.dev) + SQLite（better-sqlite3），DDD 分層 |
| `web/` | 前端：React + Vite，自由白板用 Excalidraw、編輯器用 TipTap、書庫用 pdf.js 與 foliate-js |
| `cli/` | `think` 指令列工具 |
| `trial/` | 試用版：伺服器的程式在瀏覽器的 Service Worker 裡跑，SQLite 用 WASM |
| `extension/` | 網頁剪輯 Chrome 擴充功能（純 JavaScript，不在 workspaces 裡） |
| `deploy/` | Docker、Litestream 與部署腳本 |

- SQLite 是唯一的真實來源（也是全文搜尋索引）；有設 Cloudflare R2 時，[Litestream](https://litestream.io) 持續備份資料庫，圖片、書檔另外排進備份。
- 架構與各功能的決定記在 [docs/architecture.md](docs/architecture.md) 與 [docs/adr/](docs/adr/README.md)。

## 在本機跑起來

需要 Node 22。

```bash
git clone https://github.com/easylive1989/think-space.git
cd think-space
npm ci
```

在 repo 根目錄建一個 `.env`（不會被 commit）：

```bash
# 擁有者的登入密碼，至少 8 個字元
OWNER_PASSWORD=change-me-please
# 登入 cookie 的簽章金鑰，至少 32 個字元：openssl rand -hex 32
SESSION_SECRET=
# 本機用 http，cookie 不能加 Secure
COOKIE_SECURE=false
```

開兩個終端機：

```bash
npm run dev -w server   # API，http://localhost:8787（資料在 server/data/）
npm run dev -w web      # 網頁，http://localhost:5173（/api 轉給上面的伺服器）
```

打開 <http://localhost:5173>，用上面的密碼登入。

## 自架

`Dockerfile` 會 build 出一個容器，裡面有 API 與網頁，資料放在 `/data`（SQLite 與檔案）：

```bash
docker build -t think-space .
docker run -d --name think-space \
  -p 127.0.0.1:8787:8787 \
  -v think-data:/data \
  --env-file .env \
  think-space
```

`.env` 的所有設定與說明見 [`deploy/env.example`](deploy/env.example)，最少要有：

- `OWNER_PASSWORD` 或 `OWNER_EMAIL`（擁有者用 Google 登入時，另外設 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` 與 `PRIMARY_HOSTS`）
- `SESSION_SECRET`（至少 32 個字元）
- `TRUST_PROXY=true`（前面有反向代理時，見下面）

選用的設定：`THINK_API_TOKEN`（給 `think` CLI 用）、`QUOTA_BYTES`（空間上限）、`R2_*`（備份到 Cloudflare R2，設了之後容器啟動時如果沒有資料庫會先從 R2 還原）。

**對外開放之前：**

- 換掉範例的密碼，並刪掉 `.env` 的 `COOKIE_SECURE=false`（那是給本機 http 用的）。
- 改寫 `/privacy` 頁（`web/src/i18n/` 的 `privacy.*`）：現在寫的是作者的網站（Oracle Cloud 主機、Cloudflare），不一定是你的情況。

**一定要放在 HTTPS 反向代理後面**（Caddy、nginx、Cloudflare Tunnel 等），並讓代理用訪客的真實 IP 覆寫 `X-Forwarded-For`（例如 Caddy 的 `header_up X-Forwarded-For {client_ip}`）。設 `TRUST_PROXY=true` 之後，登入與 API token 的速率限制才看這個 header 的最後一項；沒設時看連線的 IP，在代理後面所有訪客就共用一個額度，任何人猜錯幾次密碼你就登入不了（log 會提醒一次）。設了之後容器的 port 不能直接開到公網，不然任何人都能自己帶這個 header 繞過限制，上面的 `docker run` 只綁在 `127.0.0.1` 也是這個原因。

不用 Docker、直接跑 `npm run serve -w server` 的話，要自己設 `NODE_ENV=production`（測試用的 `*_BASE_URL` 只在 production 會被擋下）與 `WEB_DIST`（`npm run build -w web` 的輸出 `web/dist` 的絕對路徑）。

### CLI 與擴充功能連到自己的網站

`think` CLI 與剪輯擴充功能沒有預設的網址，要先填你的：

- CLI：`think login --url https://你的網址 --token-stdin`，或設環境變數 `THINK_URL`。
- 擴充功能：在擴充功能的「選項」填你的網址，Chrome 會問一次要不要允許存取那個網域。

### 作者自己的部署

[docs/deploy.md](docs/deploy.md)、`.github/workflows/deploy.yml` 的 deploy job 與 `landing/` 是作者自己的環境（特定的 VPS、Cloudflare Tunnel、自動部署、landing page），不是通用的部署步驟；只能當參考，照抄不會動。

## 開發

```bash
npm test                                    # 所有單元測試（含架構測試）
npm run typecheck --workspaces --if-present
npm run e2e -w web                          # e2e，需要 Chrome；單一情境：npm run e2e -w web -- canvas
npm run e2e -w web -- perf                  # 效能量測
npm run build -w cli                        # 打包 think CLI
```

- 測試永遠不打到外部服務：AI 供應商與 Google 登入都有假的 server（`web/e2e/fake-*.ts`）。
- 分層、bundle 邊界、樣式 token、介面文字等規則由 `npm test` 裡的架構測試檢查，清單見 [docs/testing.md](docs/testing.md)。
- 想參與的話，先讀 [CLAUDE.md](CLAUDE.md)（開發規則與品質要求）與 [AGENTS.md](AGENTS.md)（專案地圖）。這個專案大部分是和 Claude Code 一起寫的，文件也是寫給人和 AI agent 一起看的。

## 安全性

發現漏洞請不要開公開的 issue，照 [SECURITY.md](SECURITY.md) 私下回報。

## 授權

[MIT](LICENSE)
