# Think Space 部署手冊

> 這份寫的是作者自己的網站（`thinkspace.page`）怎麼部署，網址、主機名稱與路徑都是他的。要架自己的網站，看 [README 的「自架」](../README.md#自架)，不要照抄這裡的網址與指令。

網址：`https://paul.thinkspace.page`（2026-11-18 起；舊的 `https://think.paul-learning.dev` 照樣能用，見下面「主要網址改成 paul.thinkspace.page」）。`https://thinkspace.page`（根網域）是 landing page（[landing.md](landing.md)），不是網站。
主機：`ssh oracle-arm`（Ubuntu 24.04、arm64）。程式在 `/home/ubuntu/think-space`。

## 架構

```
瀏覽器 ──HTTPS──► Cloudflare 邊緣（在這裡終結 TLS）
                     │  Cloudflare Tunnel
                     ▼
              cloudflared 容器（/home/ubuntu/cloudflared，edge 網路）
                     │  HTTP，edge 網路
                     ▼
              共用 Caddy（/home/ubuntu/ingress，:8080，不對外開放）
                     │  edge 網路
                     ▼
              think-space 容器（:8787，API + 前端檔案）
                     │
                     ├─ volume think-data：SQLite（think.db，真實來源）與圖片、書檔、影片（files/）
                     └─ 備份 ──► Cloudflare R2（Litestream、每日快照、檔案）
```

- 對外的 HTTP/HTTPS 全部走 Cloudflare Tunnel：Caddy 不對外開 80/443，也不申請 Let's Encrypt 憑證；主機對外只開 SSH 22。DNS 是橘雲 CNAME，指向 `<tunnel-id>.cfargotunnel.com`。
- 共用 Caddyfile 的唯一來源是 [vm-ops](https://github.com/easylive1989/vm-ops) repo 的 `hosts/free-arm-vm/config/ingress/Caddyfile`。這個 repo 的 [`deploy/Caddyfile.think-space`](../deploy/Caddyfile.think-space) 只是 think 那段 site block 的參考副本。
- 容器**不對外開 port**，只有 Caddy 進得來。登入的速率限制看 `X-Forwarded-For` 的最後一項（`compose.yml` 與 `compose.instance.yml` 設了 `TRUST_PROXY=true`，[ADR 0098](adr/0098-no-owner-defaults-trust-proxy.md)），只有流量經過 Caddy 時才正確，所以絕對不要在 `compose.yml` 加 `ports`。沒設 `TRUST_PROXY` 的伺服器不看這個 header，用連線的 IP。現在之所以正確，是靠 vm-ops Caddyfile 裡 think site block 的 `header_up X-Forwarded-For {client_ip}`：Caddy 信任 cloudflared，原本會保留原值再接上 cloudflared 的 IP，最後一項就成了所有人共用的 `172.20.0.x`。拿掉這行，所有訪客就會共用同一個限流額度。
- image：自動部署把 commit 的原始碼傳到 VPS 的 `~/think-space/src`，在 VPS 上 build；從本機部署（`./deploy/deploy.sh`）則在 Mac 上 build（和 VPS 同為 arm64），用 ssh 傳過去。VPS 上都不需要裝 Node。

## 安全相關的設定（2026-11-01 security review 之後）

- **AI key 不在伺服器（2026-11-18）：** 使用者的 AI API key（Claude、OpenAI、Groq）只存在他們的瀏覽器，用的時候隨請求的 `X-Think-Key-Anthropic`／`-OpenAI`／`-Groq` header 送來，伺服器只放在記憶體到那個工作結束。**這些 header 不能進任何 log**：伺服器自己沒有 request log；Caddy 預設不開 access log，開了（`log` directive）就會把請求的 header 連 key 一起記下來，所以 think 的 site block 不要開，真的要開就用 `format filter` 把 `request>headers>X-Think-Key-*` 刪掉（`Cookie`、`Authorization` 也是）。Cloudflare 的 log（Logpush 等）同理不要記請求 header。
- **以前存在 `think.db` 的 key：** 2026-11-18 以前 key 明文存在 `meta` 表。升級後每次開資料庫都會刪（停用帳號的資料庫在啟動時刪），但舊的值在 WAL、Litestream 7 天的時間點還原、本機的 file replica、R2 30 天的每日快照過期前還在：舊的備份照樣當成秘密看待，**上線後到各供應商撤銷舊 key、換一把新的**，再到設定頁（每個瀏覽器、每個主機、加到主畫面的 app 各自）輸入。回滾到舊版時舊版的設定頁會把 key 再寫回資料庫，再升級時會再刪。
- **HSTS：** 這個 repo 不管 TLS（Cloudflare 終結），`Strict-Transport-Security` 在 Cloudflare 儀表板開（SSL/TLS → Edge Certificates → HSTS），repo 裡沒有也不用加。2026-11-01 已開：max-age 6 個月、不含子網域、不 preload、加 `X-Content-Type-Options: nosniff`。
- **登入限流：** 每個 IP 一分鐘 5 次失敗。全站一分鐘超過 30 次失敗（表示有人從很多 IP 猜）只寫進容器 log（`docker compose logs` 找 `login:`），不會把所有人鎖住，不然任何人花幾個 IP 就能讓擁有者登不進來。要擋分散式猜密碼，在 Cloudflare 加 rate limiting rule 針對 `POST /api/auth/login`，並用長一點的密碼。
- **登出所有裝置：** 設定頁「帳號」的「登出所有裝置」讓之前每一次登入都失效（session 帶 epoch，存在 `meta` 表的 `session.epoch`）。沒有 epoch 的資料庫（全新的）從當下的時間戳開始，大於舊資料庫發過的任何 epoch，所以換掉資料庫不會讓舊的 cookie 復活。
- **`ANTHROPIC_BASE_URL`：** 只給測試與 e2e 用；正式環境（`NODE_ENV=production`）設了會拒絕啟動。

## 第一次設定

1. **秘密設定**：在 VPS 上手動建立 `/home/ubuntu/think-space/.env`，內容照 [`deploy/env.example`](../deploy/env.example)，然後 `chmod 600 .env`。部署腳本不會複製或讀出這個檔案。
2. **部署**：`SKIP_URL_CHECK=1 ./deploy/deploy.sh`（Caddy 與 Tunnel 還不認得這個網址，所以先跳過對外檢查）。第一次啟動時，有設 R2 而且 R2 上有備份就先從 R2 還原（見下面「從 R2 還原」），不然資料庫是空的。
3. **入口（Caddyfile、cloudflared、DNS）**：照 vm-ops repo `hosts/free-arm-vm/README.md`「Cloudflare Tunnel」一節的「加網域」步驟做，要動三個地方：
   - vm-ops 的共用 Caddyfile 加 think 的 site block（內容見 [`deploy/Caddyfile.think-space`](../deploy/Caddyfile.think-space)），再 reload Caddy。
   - cloudflared 的 `config.yml` 加一條 ingress，再重啟 cloudflared。
   - 用 `tunnel route dns` 建立 DNS：`think.paul-learning.dev`（舊網址）是橘雲 CNAME → `<tunnel-id>.cfargotunnel.com`。現在的 `paul.thinkspace.page` 走 `*.thinkspace.page` 的萬用字元（見下面「開放別的帳號」）。

   不要把 `Caddyfile.think-space` 直接 append 到共用 Caddyfile：它用到的 `(tunnel)` snippet 定義在共用檔裡，而且共用檔以 vm-ops 為準。

## 自動部署（GitHub Actions）

`.github/workflows/deploy.yml` 的流程：

- 每次 push 和 pull request：在 GitHub 上跑 typecheck、server 與 web 單元測試、部署腳本檢查。
- 合併（push）到 `main`：測試通過就部署，放上去的是 `main` 上最新、測試通過的 commit（`deploy/pick-commit.sh`，[ADR 0127](adr/0127-deploy-newest-tested.md)）；它通常就是這次合併的（2026-12-24 起，[ADR 0100](adr/0100-deploy-on-merge.md)；之前是每天凌晨 4:00 一次），等同在本機跑 `THINK_BUILD=remote ./deploy/deploy.sh`。它把這個 commit 的原始碼傳到 VPS 的 `~/think-space/src`，在 VPS 上 build（VPS 是 arm64，GitHub 的免費機器是 x86），換版後檢查健康與對外網址，失敗就自動回滾。網站已經在跑那個 commit（容器的 image tag 是它的 short sha）或更新的時跳過部署。部署失敗回滾了不會自己再試：修好再合併，或手動部署。
- 手動部署：GitHub 的 Actions 頁面 →「test and deploy」→「Run workflow」，分支選 `main`。手動的一定部署（就算網站已經是這個 commit，可以用來重新部署）；選別的分支只跑測試（Tailscale 只認 `main`）。
- 同一時間只會有一個部署在跑；其他的排隊等它做完。GitHub 只留最後一個排隊的，它不一定是最新的 commit，所以輪到時才決定放哪個。

只有設了變數 `DEPLOY_ENABLED=true` 的 repo 會部署，fork 與複製出去的 repo 只跑測試。需要的 repo variables：`DEPLOY_ENABLED`、`TS_OAUTH_CLIENT_ID`、`TS_AUDIENCE`（Tailscale 的 trust credential）。Actions 的 log 可能是公開的，所以在那裡部署失敗時不印容器的 log，只說到主機上看。

需要的 repo secrets（Settings → Secrets and variables → Actions）：

- `VPS_TAILNET_HOST`：VPS 的 tailnet 位址。不是秘密，放在 secret 是因為公開 repo 的 log 誰都看得到，secret 會被遮住。
- `DEPLOY_SSH_KEY`：部署專用的 SSH 私鑰。對應的公鑰在 VPS `~/.ssh/authorized_keys`，註解是 `github-actions think-space public deploy`。要撤銷權限，就從 authorized_keys 刪掉那一行。
- `VPS_KNOWN_HOSTS`：VPS 的 host key，防止連到假冒的主機。照 `ssh-keyscan <VPS 的公網 IP>` 的輸出存（這個 repo 是公開的，IP 不寫在這裡）；workflow 把每一筆改記在 `think-vps` 這個名字底下，連的是 tailnet 位址，靠 ssh 設定的 `HostKeyAlias think-vps` 對到它。

部署經 Tailscale 連 VPS，不走公網的 SSH port：deploy job 先用 `tailscale/github-action` 加入 tailnet（臨時的 `tag:ci` 節點，job 結束就移除），再連 VPS 的 tailnet 位址（secret `VPS_TAILNET_HOST`；tailnet 以外連不到）。認證是 GitHub OIDC（workload identity federation），不需要 secret；Tailscale 那邊的 trust credential 只認這個 repo 的 `main` 分支，所以其他分支跑不了部署。tailnet 的設定與 policy 記在 vm-ops 的 `hosts/free-arm-vm/`。

e2e 測試在 GitHub Actions 也跑（`.github/workflows/e2e.yml`），但只回報、不擋合併，也不擋部署（[ADR 0104](adr/0104-e2e-in-ci.md)）；合併前要通過的那次在本機跑（`npm run e2e -w web`）。

## 平常部署（從本機）

```bash
./deploy/deploy.sh
```

依序做這些事：
1. 確認工作目錄沒有未 commit 的變更。
2. 在 Mac build `think-space:<commit>`，傳到 VPS。
3. 換上新版，等容器變成 healthy（最多 90 秒）。
4. 檢查對外網址（`/api/auth/me`，會經過依主機分派，所以 `PRIMARY_HOSTS` 寫錯會在這裡失敗並回滾）。
5. VPS 上只保留最近 3 個版本的 image。

健康檢查失敗時，會印出最後 80 行 log，並自動換回上一版。

停止容器時（`docker stop`、部署換版）伺服器先停下背景工作，Litestream 再做最後一次上傳。

## 回滾

```bash
./deploy/deploy.sh rollback
```

換回上一次成功的部署之前跑的那一版（記在 VPS 的 `.previous-tag`）。

## 關掉 Service Worker

網站的 Service Worker（[ADR 0140](adr/0140-offline-shell.md)）出問題時：把 `web/vite-service-worker.ts` 的 `ON` 改成 `false`，合併、部署。之後 `/sw.js` 是 `web/sw/let-go.js`，瀏覽器下次打開網站時會換成它：清掉留下的檔案、取消註冊、重新載入。回滾到 2026-12-31 以前的版本也會取消註冊，只是留下的程式檔不會清掉（裡面沒有使用者的內容）。

## 改了 `.env` 之後重啟

```bash
./deploy/deploy.sh restart          # 你的網站
./deploy/deploy.sh restart <名稱>   # 別人的
```

用現在跑的那一版重新啟動，等健康、檢查網址。不要在 VPS 上直接 `docker compose up`：容器會變成 `latest`，看不出是哪一版。

回滾到 2026-11-09 拿掉 Notion 之前的版本時，見下面「Notion（2026-11-09 拿掉）」：**不要從 Notion 重建**。

## 查看狀態與 log

```bash
./deploy/deploy.sh status                 # 容器狀態、space 與元素數量、R2 備份的狀態
ssh oracle-arm docker logs -f think-space  # 即時 log
```

## think CLI 的 API token

`think`（給 AI 用的指令列工具，見 [docs/cli.md](cli.md)）用 VPS `.env` 裡的 `THINK_API_TOKEN` 登入。這個 token 等同擁有者，至少 32 字元；沒有設定時，token 登入完全關閉。

- **設定或更換：** 改 VPS 的 `~/think-space/.env`，再重啟容器：`./deploy/deploy.sh restart`。換掉舊值，用舊 token 的 AI 就立刻失效。
- **本機：** `think login --url https://<你的網址> --token-stdin`，貼上 token 後按 Ctrl-D。token 會存在 `~/.config/think-space/config.json`（權限 600）。
- **錯誤的 token：** 和沒登入一樣：每一條 API 都回 401。同一個來源錯 5 次後，一分鐘內帶 token 的請求一律回 429。

## 擁有者與空間上限（`OWNER_EMAIL`、`OWNER_PASSWORD`、`QUOTA_BYTES`，2026-12-09）

一個網站只有一個擁有者，沒有管理頁、沒有邀請（設計見 [2026-12-09-single-owner-design.md](superpowers/specs/2026-12-09-single-owner-design.md)）。誰是擁有者由 `.env` 決定：

- **`OWNER_EMAIL`**：擁有者的 Google email。第一個用這個 email（Google 驗證過的，不分大小寫）登入的 Google 帳號就成為擁有者，之後只認那個 Google 帳號（存的是 Google 的識別碼，不是 email，所以之後改 `OWNER_EMAIL` 不會換人；要換人得在 `accounts.db` 把主帳號的 Google 連結清掉）。設了 `OWNER_EMAIL` 的網站不能解除 Google 連結（有密碼也一樣：解除後同一個 email 下次登入又會認領）。建議用 Gmail 或 Google Workspace 的地址。要先設好 Google 登入（`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`PRIMARY_HOSTS`），不然容器拒絕啟動。
- **`OWNER_PASSWORD`**：可以不設。沒設時登入頁只有「用 Google 登入」，`POST /api/auth/login` 一律 401，「帳號」頁也沒有「解除連結」（不然就沒有人進得來），也不能換成別的 Google 帳號（沒有回頭路）。兩個都沒設，容器拒絕啟動。
- **`QUOTA_BYTES`**：這個網站的空間上限（bytes，整數，1 到 2^40；例如 2 GB 是 `2147483648`）。沒設就沒有上限。設了以後「帳號」頁有「空間」，到上限時圖片、影片、書、互動頁、AI 的圖與附件都存不進去（「空間已滿」），打字照常。
- `ADMIN_HOST` 不再讀（留在 `.env` 也沒關係）；`admin.thinkspace.page` 現在和任何沒有帳號的主機一樣是 404，DNS 與 Google 的 redirect URI 不用為它留著。

已經有 `OWNER_PASSWORD` 的 `.env` 不用改：密碼照舊能登入，「帳號」頁照舊可以連結、解除 Google 帳號。

## 多帳號（`PRIMARY_HOSTS`、Google 登入、`*.thinkspace.page`）

設計見 [docs/superpowers/specs/2026-11-13-multi-account-design.md](superpowers/specs/2026-11-13-multi-account-design.md)。伺服器依請求的主機名稱決定是哪個帳號；帳號清單與邀請在 `/data/accounts.db`（`DB_PATH` 旁邊），Paul 的主帳號照舊用 `/data/think.db` 與 `/data/files`，別的帳號在 `/data/accounts/<id>/think.db` 與 `/data/accounts/<id>/files/`。

- **`PRIMARY_HOSTS`**（`.env`，逗號分隔，現在是 `paul.thinkspace.page,think.paul-learning.dev`）：主帳號的主機名稱。**第一個是「登入主機」**：Google 登入的 callback（`https://<第一個>/api/auth/google/callback`）在這裡。**沒設時主帳號接所有主機**，和多帳號之前一樣，但不能用 Google 登入（設了 `GOOGLE_CLIENT_ID` 卻沒設 `PRIMARY_HOSTS`，容器拒絕啟動）；設了之後，沒登記的主機一律 404。開放別的帳號（`*.thinkspace.page` 指到這台）之前一定要設，不然沒登記的子網域會開到 Paul 的帳號。
  - **改完重啟後馬上檢查**：`curl -fsS https://paul.thinkspace.page/api/auth/me`。回 404 就是 `PRIMARY_HOSTS` 寫錯了（整個網站，包括 Paul，都會是 404，但容器的健康檢查照樣是好的）：改回 `.env` 再重啟。
  - `PRIMARY_HOSTS` 不能有別的帳號已經在用的主機名稱，不然伺服器起不來（log 裡是 `UNIQUE constraint failed: account_hosts.host`）。
- 帳號只看 `Host`，不看 `X-Forwarded-Host`。Cloudflare Tunnel、Caddy 都會保留原本的 `Host`；設了 `PRIMARY_HOSTS` 之後，用別的名字連到伺服器（IP、`think-space:8787` 之類）一律 404。
- `/api/health` 不分主機，容器的健康檢查（打 `127.0.0.1`）不受 `PRIMARY_HOSTS` 影響；它只檢查 `accounts.db` 與主帳號的資料庫（別的帳號打不開只影響它自己：那個網址回 500、寫 log）。`deploy.sh` 對外的檢查打 `/api/auth/me`，會經過依主機分派，所以 `PRIMARY_HOSTS` 沒有包含對外網址的主機時，部署會失敗並自動換回上一版的 image（`.env` 不會變，要自己改回來）。
- **回滾到多帳號之前的版本**（2026-11-13 以前）：資料都在，舊版不理 `accounts.db` 與 `accounts/`。但新版發的登入 cookie 舊版不認，Paul 要重新登入；別的帳號的網址（如果 DNS 已經指過來）會開到 Paul 的網站（只是訪客），他們的 token 是 401。
- 別的帳號在伺服器開始接請求之後才在背景打開（要從 R2 還原的可能要幾分鐘，只有那個網址的請求等它）；打不開的那個網址回 500、寫 log，一分鐘後才再試。

### Google 登入

`.env` 有 `GOOGLE_CLIENT_ID` 與 `GOOGLE_CLIENT_SECRET` 才有 Google 登入（兩個一起設，而且要先設好 `PRIMARY_HOSTS`，不然容器拒絕啟動）；沒設時網站只有密碼（`OWNER_PASSWORD`）。設定一次：

1. [Google Cloud Console](https://console.cloud.google.com/) 建一個專案（例如「Think Space」）。
2. 「Google Auth Platform」→「Branding」：App 名稱「Think Space」、支援 email、開發者聯絡 email；應用程式首頁 `https://paul.thinkspace.page`、隱私權政策 `https://paul.thinkspace.page/privacy`（網站的 `/privacy`，沒填 Google 不讓發布）；授權網域（Authorized domains）加 `thinkspace.page`（callback 所在的網域）。
3. 「Audience」：User type 選 **External**，按「Publish app」改成 **In production**（只要 `openid`、`email`、`profile` 三個基本 scope，不需要 Google 審核；留在 Testing 的話只有加進測試名單的人能登入）。
4. 「Data Access」：scope 加 `openid`、`.../auth/userinfo.email`、`.../auth/userinfo.profile`。
5. 「Clients」→「Create client」：類型 **Web application**；Authorized redirect URIs **只填一個**：`https://paul.thinkspace.page/api/auth/google/callback`（`PRIMARY_HOSTS` 的第一個；別的帳號的登入都經過這裡再交接回自己的網址，不用一個一個登記）。
6. 把 Client ID 與 Client secret 寫進 VPS 的 `~/think-space/.env`（`GOOGLE_CLIENT_ID=`、`GOOGLE_CLIENT_SECRET=`），重啟容器：`./deploy/deploy.sh restart`。**secret 不要貼到別的地方、不要 commit。**
7. Paul 先用密碼登入，到「帳號」頁按「連結 Google 帳號」，之後就能用 Google 登入（密碼照舊可以用，是 Google 出問題時的備用）。

### 主要網址改成 paul.thinkspace.page（2026-11-18）

Paul 的網站從 `think.paul-learning.dev` 搬到 `paul.thinkspace.page`，根網域 `thinkspace.page` 照舊是 landing page。舊網址留著當第二個名字（同一個帳號、同一份資料；登入 cookie 各網址分開，在舊網址要在那裡另外登入）。程式裡的預設網址（CLI、擴充功能、`deploy.sh` 的對外檢查、skills、文件）都已經是 `paul.thinkspace.page`。DNS、cloudflared、Caddy 不用動：`*.thinkspace.page` 的萬用字元已經涵蓋它。**要先做完 1–2 才合併那次的 PR**：`deploy.sh` 對外檢查打 `https://paul.thinkspace.page/api/auth/me`，`PRIMARY_HOSTS` 還沒改就合併，部署會失敗並換回上一版。

1. **`.env`：** `PRIMARY_HOSTS=paul.thinkspace.page,think.paul-learning.dev`（**順序重要**：第一個是登入主機，Google 的 callback 在那裡），重啟容器（`./deploy/deploy.sh restart`），馬上 `curl -fsS https://paul.thinkspace.page/api/auth/me` 與 `curl -fsS https://think.paul-learning.dev/api/auth/me` 都要是 200。
2. **Google Cloud Console**（和 1 一起做：一重啟，Google 登入就走新的 callback）：Branding 的首頁、隱私權政策改成 `https://paul.thinkspace.page`、`https://paul.thinkspace.page/privacy`，Authorized domains 加 `thinkspace.page`；Client 的 Authorized redirect URIs 加 `https://paul.thinkspace.page/api/auth/google/callback`（舊的那條等新的能登入再刪）。
3. **HSTS：** `thinkspace.page` 的 zone 也開（SSL/TLS → Edge Certificates → HSTS，和 paul-learning.dev 一樣：不含子網域）。
4. 合併 PR，等部署成功。
5. **本機：** `think login --url https://paul.thinkspace.page --token-stdin`（新聞 AI 的 Mac 也是）；Chrome 擴充功能重新載入（新版有 `*.thinkspace.page` 的權限），選項裡填過舊網址就改掉；Claude connector 可以刪掉重加 `https://paul.thinkspace.page/mcp`（舊的在舊網址照樣能用）；手機加到主畫面的捷徑要用新網址重加。
6. **別的 repo：** 部落格（paul-learning.dev）build 時讀的網址、vm-ops 的文件，改成 `paul.thinkspace.page`（舊網址照樣能用，不急）。2026-11-27 起 `/api/public/*` 拿掉了，部落格改用只讀的 API token，見 [blog-read-only-token.md](blog-read-only-token.md)。

別人的帳號不受影響。

### 管理頁（已移除）

管理頁、邀請與 `ADMIN_HOST` 2026-12-09 拿掉了（見上面「擁有者與空間上限」）：`/admin`、`/invite/…` 是「找不到這個頁面」，`/api/admin/*` 是 404。

### 開放別的帳號（`*.thinkspace.page`）

前提：`PRIMARY_HOSTS` 與 Google 登入都設好了，`thinkspace.page` 和 `paul-learning.dev` 在同一個 Cloudflare 帳號裡（在 Cloudflare Registrar 買的就是）。網路（照 vm-ops repo `hosts/free-arm-vm/README.md`「Cloudflare Tunnel」一節的「加網域」步驟，三個地方）：

- **DNS：** 在 Cloudflare 後台 `thinkspace.page` 的 zone 手動加一筆：類型 CNAME、名稱 `*`、目標 `<tunnel-id>.cfargotunnel.com`、橘雲（Proxied）。不要用 `cloudflared tunnel route dns`：它把紀錄建在 cloudflared 登入時選的 zone（`paul-learning.dev`），會變成 `*.thinkspace.page.paul-learning.dev`。Cloudflare 的免費憑證（Universal SSL）涵蓋 `*.thinkspace.page`。
- **cloudflared：** `config.yml` 的 ingress 加 `hostname: "*.thinkspace.page"`，service 和 think 那條一樣指到共用 Caddy；要放在最後那條 catch-all（`service: http_status:404`）**之前**。再重啟 cloudflared。
- **Caddy：** vm-ops 的共用 Caddyfile 加 `http://*.thinkspace.page:8080` 的 site block（內容見 [`deploy/Caddyfile.think-space`](../deploy/Caddyfile.think-space)，和 think 那段一樣要 `header_up X-Forwarded-For {client_ip}`），再 reload Caddy。

網站上已經沒有辦法新增別的帳號（管理頁與邀請 2026-12-09 拿掉了）。要讓別人用，是在這台主機上另外跑一個容器、一人一個網站：見下面「幫別人開一個網站」；`accounts.db` 裡已經有的別的帳號照舊能用（目前沒有）。

## 幫別人開一個網站（一人一個容器，2026-12-10）

每個人一個完全獨立的 Think Space：自己的容器 `think-space-<名稱>`、資料 volume、`.env`（`~/think-space/instances/<名稱>/.env`）、`SESSION_SECRET`、擁有者、空間上限、R2 備份，網址是 `<名稱>.thinkspace.page`。大家用同一個 image。有哪些人、email 是什麼只在主機上，不寫進這個 repo。設計見 [specs/2026-12-10-instances-design.md](superpowers/specs/2026-12-10-instances-design.md)。

名稱是小寫英數與 `-`（最多 30 個字）；`paul`、`try`、`www`、`admin`、`invite` 不能用。

### 一次性的設定：Caddy

DNS 與 cloudflared 已經是 `*.thinkspace.page` 的萬用字元，不用動。vm-ops 的共用 Caddyfile 裡 `http://*.thinkspace.page:8080` 那一段換成 [`deploy/Caddyfile.think-space`](../deploy/Caddyfile.think-space) 的新版（依子網域轉到 `think-space-<名稱>`），舊網址 `think.paul-learning.dev` 那一段的 `reverse_proxy think-space:8787` 也改成 `think-space-paul:8787`（`think-space` 這個名字在 `edge` 網路上不保證只有你的容器），先 `caddy validate` 再 reload。**先部署有 `think-space-paul` 別名的那一版，再改 Caddy**，不然 `paul.thinkspace.page` 會先變成 502。之後加人不用再改 Caddy。沒有人用的子網域是 502。

### 加一個人

1. `./deploy/deploy.sh add <名稱> --email <他的 Google email>`：在主機上建資料夾與 `.env`（只有 ubuntu 讀得到）。`SESSION_SECRET` 在主機上產生，Google 的 client 從你的 `.env` 在主機上帶過去，都不經過你的電腦。空間上限預設 500M（新網站一律先給 500M，2026-12-20）；要別的大小加 `--quota`，是 `500M`、`2G` 或 bytes。
2. Google Cloud 的 OAuth client 多登記一條 redirect URI：`https://<名稱>.thinkspace.page/api/auth/google/callback`（每個網站是自己的登入主機）。
3. R2：在 Cloudflare 建一個只給他的 bucket、一把只能讀寫那個 bucket 的 API token、`snapshots/` 7 天的 lifecycle rule（和「備份到 R2」一樣），然後在主機上把 `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET` 填進 `~/think-space/instances/<名稱>/.env`。不填就沒有備份（他的設定頁同步狀態點是黃的）。
4. `./deploy/deploy.sh up <名稱>`：用你的網站正在跑的那一版啟動，等健康、檢查 `https://<名稱>.thinkspace.page/api/auth/me`。不行就印 log：第一次啟動就不健康的會停掉；健康但網址不通的留著（通常是 Caddy 還沒改，或 `.env` 的 `PRIMARY_HOSTS` 不對），修好再 `up` 一次。
5. 請他打開 `https://<名稱>.thinkspace.page` 用那個 Google 帳號登入：第一個用這個 email 登入的 Google 帳號就是擁有者。

### 平常

- 部署（合併到 `main`、手動、`./deploy/deploy.sh`）：image 只 build 一次，先換你的網站；你的不健康就照舊回滾，別人的完全不碰。接著一個一個換別人的：某一個起不來、不健康或網址不通就只回滾那一個（沒有上一版可回時：第一次啟動就不健康的停掉，其他的留著不動），其他照常，最後這次部署算失敗、寫出是哪幾個。被回滾的那個要等下一次部署才會再換，急的話自己處理：修好後 `./deploy/deploy.sh up <名稱>`（或在 Actions 手動 Run workflow）。
- `./deploy/deploy.sh status`：列出每個網站與停著的。log：`ssh oracle-arm docker logs -f think-space-<名稱>`。
- `./deploy/deploy.sh rollback <名稱>`：只把那個網站換回上一版（停著的不會被啟動）。
- `./deploy/deploy.sh stop <名稱>`：停掉容器、資料留著，之後的部署不碰它，`up` 才再啟動。
- 改上限或設定：在主機上改那個 `.env`（`QUOTA_BYTES` 等），再 `up <名稱>`。容器的記憶體與 CPU 上限寫在同一個資料夾的 `limits.env`（`THINK_MEMORY=2g`、`THINK_CPUS=2`，沒寫是 1g 與 1.5）：compose 只從這個檔案填設定，不讀 `.env`，所以 `.env` 的值有 `$` 也沒關係、不會被印進 log；`limits.env` 不要放秘密。
- 名稱會不會被看到：GitHub Actions 的 log 是公開的，部署時每個名稱都先遮成 `***`。子網域本身不是秘密（知道網址的人就看得到登入頁），但清單不會出現在 repo 或 log。
- 清舊 image 時，還有容器在用的、`rollback` 會換回去的版本會留著。

### 刪掉一個人的網站

沒有指令，免得手滑：`./deploy/deploy.sh stop <名稱>`，確認對方已經匯出資料後在主機上 `docker volume rm think-space-<名稱>_think-data`、刪掉 `~/think-space/instances/<名稱>/`，再到 Cloudflare 刪他的 R2 bucket 與 token、到 Google Cloud 拿掉那條 redirect URI。

## 本機試用版（try.thinkspace.page）

試用版（設計見 [2026-11-19-trial-design.md](superpowers/specs/2026-11-19-trial-design.md)）是放在 Cloudflare Pages 的靜態網站，資料只在訪客的瀏覽器裡。**VPS、Caddy、cloudflared 都不用動**，部署和正式站分開：push 到 `main` 不會更新它。

- **怎麼部署：** Paul 在自己的電腦上手動跑（2026-11-19，Paul 的要求）：沒有 GitHub Actions、沒有 Cloudflare 的自動 build、沒有分支或 tag，也沒有排程。在 repo 根目錄 `npm run deploy -w trial`（`trial/scripts/deploy.sh`）：先用伺服器的抓取與擷取程式寫 `trial-feeds.json`（`npm run feeds -w trial`，抓不到的訂閱保留線上那份的內容），再 `npm run build:site -w trial`、`node trial/scripts/check-site.mjs`，最後用 wrangler 傳到 Pages。
- **它是哪一版：** 你電腦上目前的 commit（版本名稱是 `trial-<commit>`）。試用版做好就固定，正式站之後的修改只有你再跑一次時才會進去；通常在更新過的 `main` 上跑。有沒 commit 的修改時會提醒，照樣 build 進去。
- **RSS 什麼時候更新：** 只有你跑的時候。收件匣只收 30 天內的條目（`INBOX_DAYS`），所以超過一個月沒跑，試用版的收件匣會是空的；想讓它有新東西就再跑一次。
- **只 build 不上傳：** `TRIAL_NO_UPLOAD=1 npm run deploy -w trial`，輸出在 `trial/dist/site`（網頁、`sw.js`、`sqlite3.wasm`、`_headers`、`trial-feeds.json`）。`TRIAL_HOSTS` 預設是 `try.thinkspace.page`：Service Worker 只在這些主機上運作，別的主機上會自己取消註冊。

### 第一次上線

1. 電腦上要有 Node 22，repo 裡先 `npm ci`（`node_modules` 已經在、但是舊的時候 deploy 腳本不會自己裝，build 會停在 `licenses: … is not installed`，再跑一次 `npm ci`）。
2. `npx wrangler login`：瀏覽器打開 Cloudflare 的授權頁，按允許。登入資訊只在你的電腦上（wrangler 自己的設定檔），不在 repo、不在 GitHub。
3. 建 Pages 專案（一次）：`npx wrangler pages project create think-space-trial --production-branch main`（或後台 Workers & Pages › 建立 › Pages › 直接上傳，名稱 `think-space-trial`）。
4. `npm run deploy -w trial`。
5. 專案的「自訂網域」加 `try.thinkspace.page`。Pages 會在 `thinkspace.page` 的 zone 建一筆 `try` 的 CNAME，蓋過指到 VPS 的萬用字元 `*`；沒有建（用 API 加網域時，狀態停在「CNAME record not set」）就自己到 DNS 加：CNAME `try` → `think-space-trial.pages.dev`、Proxied，幾分鐘後網域變成 active。
6. 打開 `https://try.thinkspace.page/trial-feeds.json` 看 6 個訂閱是不是都有 `fetchedAt`（有 `error` 的是網址要換，改 `trial/src/feeds.ts`；跑的時候終端機也會列出每個訂閱抓到幾則）。
7. 用手機（iPhone Safari、LINE 裡打開）走一遍：範本、新增便利貼、重新整理還在、收件匣、清空重來。landing page 的「先試試看」連到這裡（`landing/index.html`）。


### 下架

直接刪掉 Pages 專案，訪客瀏覽器裡已經裝好的 Service Worker 還會繼續攔 `/api/*` 一陣子。所以：

1. 讓試用版的網站只剩一支自我取消註冊的 `sw.js`：把 `web/sw/let-go.js` 複製成一個空資料夾裡唯一的檔案，檔名改成 `sw.js`，`npx wrangler pages deploy <資料夾> --project-name think-space-trial --branch main`。瀏覽器下次檢查更新時換成它、取消註冊、重新載入。之後不要再跑 `npm run deploy -w trial`。
2. 放一段時間（至少一週）。
3. 刪 Pages 專案與自訂網域（`try` 的 CNAME 一起刪，`try.thinkspace.page` 會回到 VPS 的萬用字元，那裡是和不存在一樣的 404）、把 landing page 的「先試試看」拿掉。

正式站的 `/sw.js` 是它自己的 Service Worker（[ADR 0140](adr/0140-offline-shell.md)）：萬一試用版被部署到正式站的主機上，之後部署回來就會換成正式站的。

## 備份到 R2

設計見 [docs/superpowers/specs/2026-11-04-r2-backup-design.md](superpowers/specs/2026-11-04-r2-backup-design.md)。**2026-11-09 拿掉 Notion 同步之後，R2 是唯一的備份**（[設計](superpowers/specs/2026-11-09-remove-notion-sync-design.md)），正式站一定要設。`.env` 有 `R2_*` 時有三層備份，都在同一個 bucket：

| 層 | R2 上的位置 | 什麼時候 | 還原到 |
| --- | --- | --- | --- |
| Litestream | `db/` | 有變動時最多每分鐘上傳一次 | 1 天內任一時間點 |
| 每日快照 | `snapshots/think-<日期>.db` | 每天一次 | 7 天內的每一天（bucket 的 lifecycle rule 刪舊的；2026-11-19 以前是 30 天） |
| 圖片、書檔與影片 | `files/`（和 `FILES_DIR` 一樣的路徑） | 新增後 30 秒內 | 最新；檔案清掉時（垃圾桶、沒用到的圖片與影片、刪掉 30 天的書）R2 上的也一起刪 |
| 帳號清單（多帳號） | `accounts.db/`（Litestream） | 有變動時最多每分鐘一次 | 1 天內任一時間點 |
| 別的帳號 | `accounts/<id>/think.db/`（Litestream）、`accounts/<id>/files/`、`snapshots/accounts/<id>/` | 和上面一樣 | 和上面一樣 |

- **Litestream：** image 的 entrypoint（`deploy/entrypoint.sh`）在 `.env` 有 `R2_BUCKET` 時，用 `litestream replicate -exec` 啟動伺服器；沒有就和以前一樣直接跑 node。設定在 `deploy/litestream/r2.yml`：`think.db`、`accounts.db`，以及整個 `/data/accounts/` 資料夾（`dir` 加 `watch`，新帳號的資料庫一建立就開始備份，不用重啟）。別的帳號的資料庫不在磁碟上時，伺服器打開那個帳號前先用 `deploy/litestream/r2-account.yml`（環境變數 `ACCOUNT_ID`、`ACCOUNT_DB_PATH`）從 R2 還原，還原失敗就不打開（那個網址回 500），不會開成空的蓋掉備份；每個帳號的還原測試也用這份設定。每個資料庫 Litestream 都會定時列 R2（Class A 操作），帳號多時留意 R2 的免費額度。R2 免費方案每月 100 萬次寫入，帳號裡其他服務也算在內。
- **每日快照與圖片、書：** 伺服器自己上傳（`BackupService`）。要上傳的檔案記在 SQLite 的 `file_backups`，伺服器重開也不會漏；失敗的會越等越久再試（最多 6 小時）。
- **還原測試：** 伺服器每天在資料庫寫一個記號，等 75 秒，再用 Litestream 把 R2 上的備份還原到暫存檔、做完整的 integrity check，確認記號在裡面。
- **哪裡看：** 設定頁的「同步與備份」（`/settings/backup`，導覽列齒輪上的點就是它的狀態；只有擁有者，也可以按「立即備份」），或 `./deploy/deploy.sh status` 的 `backup`。超過兩天沒有成功的快照或還原測試、或是有檔案上傳失敗三次以上，就會列在 `problems`，「同步與備份」頁顯示紅字。
- **停止：** Litestream 收到 SIGTERM 會轉給 node、等它結束，再做最後一次上傳，所以 `stop_grace_period` 是 60 秒。
- **資料庫裡多兩張表** `_litestream_seq`、`_litestream_lock`，還有 `/data/.think.db-litestream/` 資料夾，都是 Litestream 自己的，不要動。
- **第一次設定：**
  1. 在 Cloudflare 建一個 private bucket（不開公開存取、不綁網域）。
  2. 在 bucket 的設定加一條 lifecycle rule：前綴 `snapshots/`，7 天後刪除。
  3. 建一把**只能讀寫這個 bucket** 的 R2 API token（不要和其他服務共用）。
  4. 把 `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET` 加進 VPS 的 `.env`（見 [`deploy/env.example`](../deploy/env.example)），部署或重啟容器：`./deploy/deploy.sh restart`。
  5. `docker logs think-space` 應該看到 Litestream 的 `snapshot complete`。現有的圖片與書會在接下來幾個小時內慢慢上傳完（一次 10 個、每 30 秒一批）。大約 15 分鐘後「同步與備份」頁應該有每日快照和還原測試的時間。
- **`R2_BUCKET` 是開關：** 有填就要四個都填，少了容器拒絕啟動（不會在沒有備份的情況下默默跑）；清空 `R2_BUCKET` 就是不備份。
- **備份就是秘密：** `think.db` 裡是你全部的內容，所以 R2 上的備份也一樣要保密，不另外加密（AI key 2026-11-18 起不存在伺服器，見上面「安全相關的設定」）。懷疑 token 外洩：在 Cloudflare 撤銷那把 token、換一把。

### 從 R2 還原

- **volume 不見了／換一台 VPS：** 照常部署。`think.db` 與 `accounts.db` 不存在時，entrypoint 先從 R2 還原再啟動；別的帳號的資料庫由伺服器在打開那個帳號時還原；R2 上沒有備份才是全新的（空的）資料庫。但一個已經用過的帳號（`accounts.db` 記得它的資料庫建過）不在磁碟上、R2 上又沒有它的 Litestream 備份時，伺服器**不會**把它開成空的：那個網址回 500，log 寫 `there is no backup of it`，要從 `snapshots/accounts/<id>/` 的快照手動換上（方法同下）。圖片、書檔與影片不在 volume 裡時，打開哪個就從 R2 補哪個。
- **還原到某個時間點（例如誤刪）：** 1 天內的都可以；更早的只能換回某一天的每日快照（7 天內）。
  ```bash
  ssh oracle-arm
  cd ~/think-space && docker compose stop
  # 還原到 /data/restored.db（時間是 UTC）
  # （r2.yml 也寫了 accounts.db 與帳號資料夾，平常由 entrypoint 設這兩個環境變數）
  docker compose run --rm --no-deps --entrypoint sh think-space -c \
    'export ACCOUNTS_DB_PATH=/data/accounts.db ACCOUNTS_DIR=/data/accounts && mkdir -p "$ACCOUNTS_DIR" &&
     litestream restore -config /etc/litestream/r2.yml -timestamp 2026-11-04T12:00:00Z -o /data/restored.db "$DB_PATH"'
  # 換上：現在的資料庫連同 Litestream 的狀態搬到 before-<時間>/ 留著，restored.db 改名成 think.db
  docker compose run --rm --no-deps --entrypoint sh think-space -c \
    'cd /data && d=before-$(date +%Y%m%d%H%M) && mkdir $d && mv think.db think.db-wal think.db-shm .think.db-litestream $d/; mv restored.db think.db'
  exit   # 回到自己的電腦
  ./deploy/deploy.sh restart
  ```
- **別的帳號還原到某個時間點：** 一樣先停容器，用那個帳號的設定還原（`<id>` 是 `accounts.db` 裡那個帳號的 id，資料夾 `/data/accounts/<id>/`）：
  ```bash
  docker compose run --rm --no-deps --entrypoint sh think-space -c \
    'export ACCOUNT_ID=<id> ACCOUNT_DB_PATH=/data/accounts/<id>/think.db &&
     litestream restore -config /etc/litestream/r2-account.yml -timestamp 2026-11-04T12:00:00Z -o /data/accounts/<id>/restored.db "$ACCOUNT_DB_PATH"'
  ```
  再把 `restored.db` 換成那個資料夾裡的 `think.db`。現在的資料庫要搬到 `/data/accounts/` **外面**（Litestream 會把 `/data/accounts/` 底下每個 `think.db` 都當成一個資料庫備份）：
  ```bash
  docker compose run --rm --no-deps --entrypoint sh think-space -c \
    'cd /data/accounts/<id> && d=/data/before-<id>-$(date +%Y%m%d%H%M) && mkdir $d && mv think.db think.db-wal think.db-shm .think.db-litestream $d/; mv restored.db think.db'
  exit   # 回到自己的電腦
  ./deploy/deploy.sh restart
  ```
- **Litestream 的備份也壞了：** 從 R2 的 `snapshots/` 下載前一天的快照（Cloudflare 後台就能下載），用上面同樣的方法換成 `think.db`。

## Notion（2026-11-09 拿掉）

以前 SQLite 的內容會同步到 Paul 的 Notion（「思考空間」頁面下的 Think Spaces、Think Elements 等資料庫），SQLite 遺失時可以從 Notion 重建。2026-11-09 比對過兩邊完全一致之後拿掉了（[設計](superpowers/specs/2026-11-09-remove-notion-sync-design.md)）：

- Notion 上的資料庫留著，是 2026-11-09 的快照，之後不再更新；要不要刪由 Paul 決定。
- VPS `.env` 的 `NOTION_TOKEN`、`NOTION_PARENT_PAGE_ID` 已經沒有作用。**部署之後刪掉它們**：這樣就算回滾到舊版，舊版也不會再接上 Notion。
- SQLite 裡的 `outbox`、`notion_pages`、`notion_attached_files` 表留著沒人讀寫（migration 只能往後加）。
- 回滾到拿掉之前的版本、`.env` 又還有 `NOTION_*` 時，舊版會再接上 Notion，但拿掉期間的修改不在 outbox 裡，不會補推。這時**不要從 Notion 重建**（`POST /api/sync/resync`；資料庫是空的、R2 也還原不到時舊版會自己重建）：重建會用 2026-11-09 的快照蓋掉 SQLite，之後的修改全部不見。要還原請用 R2。

## 本機的檢查腳本

- `bash deploy/test-image.sh`：build image，然後檢查健康、前端、登入、圖片上傳、正常停止、重啟後資料還在、image 大小。需要 Docker（OrbStack）。
- `bash deploy/test-deploy.sh`：以 dry run 檢查部署腳本的步驟順序，並確認它不會碰到 `.env` 的內容。
