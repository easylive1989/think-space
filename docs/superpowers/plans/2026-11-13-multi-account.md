# 多帳號：實作計畫

設計：[2026-11-13-multi-account-design.md](../specs/2026-11-13-multi-account-design.md)。Task 1 一個 PR；Task 2–6 依 Paul 的要求做在同一個 PR，全部做完、review 過再一起合併。每一步先寫會失敗的測試。**Task 4（備份）做完之前不邀請任何人**（不掉資料）。

## Task 1：帳號資料庫與依主機開資料庫（只有 Paul 一個帳號，行為不變）✅ 2026-11-13

1. `accounts.db` 的 schema 與 repository（`accounts`、`account_hosts`）；每次啟動照設定寫入 Paul 的帳號（舊的 `DB_PATH`、`FILES_DIR`、`is_admin`），主機來自新的設定 `PRIMARY_HOSTS`（沒設：主帳號接所有主機，和以前一樣；e2e 設 `localhost,127.0.0.1`）。
2. `Workspace`／`Workspaces`：把 `boot.ts` 開資料庫到 `createServices` 那段搬成 `createWorkspace(account)`；`AppDeps` 拆成全站的與每個帳號的。
3. 中介層：`Host`（去掉 port）→ 帳號 → `c.set("ws")`；未知主機 404。所有 route 改用 `c.get("ws")`。
4. 背景工作對每個帳號各跑一次，一個失敗不影響別的。
5. session token 加帳號 id（舊的三段格式當 Paul 的帳號）。

e2e（新增）：
- `accounts`：用 `127.0.0.1` 以外、沒登記的主機名稱打開網站與 `/api/spaces`，得到和不存在一樣的 404。
- 其他情境全部照舊通過（`perf` 照舊達標）。

## Task 2：Google 登入（Paul 的帳號；密碼保留）✅ 2026-11-13

1. `fake-google.ts`（authorize、token endpoint，`GOOGLE_BASE_URL` 只在非 production）；`config.ts` 讀 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`。
2. `domain/google-login.ts`：state、nonce、PKCE、`id_token` 的檢查（`iss`、`aud`、`exp`、`nonce`、`email_verified`）。
3. `/api/auth/google/start`、`/callback`、`/handoff`（主機白名單、一次性 code）。
4. 帳號頁「連結 Google 帳號」／「解除連結」；登入頁「用 Google 登入」（沒設 Google 就不顯示）。

e2e（新增 `google-login`）：
- Paul 用密碼登入後在帳號頁連結 Google，登出後用「用 Google 登入」回到首頁，是擁有者。
- 沒連結過的 Google 帳號登入：顯示「這個 Google 帳號沒有受邀」，沒有登入。
- 竄改的 handoff code、用過的 handoff code：沒有登入，回到登入頁。
- `host` 參數不是登記的主機：400，不轉址。
- 沒設 `GOOGLE_CLIENT_ID`：登入頁沒有 Google 按鈕，密碼照舊能登入。

## Task 3：每個帳號自己的 API token ✅ 2026-11-13

1. 每個帳號資料庫的新表 `api_tokens`（schema v38，只存 SHA-256、名稱、建立時間、上次使用）。
2. 中介層：Bearer 先比對這個帳號的 token，Paul 的帳號再比 `THINK_API_TOKEN`；錯的照舊限流。
3. 帳號頁「API token」：新增（只顯示一次）、列出、撤銷。

e2e（加在 `accounts`）：
- 帳號頁新增一把 token，用它打 `/api/spaces` 成功；撤銷後同一把 401。
- `THINK_API_TOKEN` 照舊能用。

## Task 4：每個帳號的備份 ✅ 2026-11-13

1. 先驗證 Litestream 0.5.17 的資料夾備份（`dir`、`pattern`、新檔案自動開始）；不行就改成新增帳號時重寫設定。
2. `BackupService`、`R2FileRecovery` 帶帳號的前綴（Paul 沒有前綴）。
3. 啟動時帳號的資料庫不存在就從 R2 還原。（`deploy/test-image.sh` 沒加：開發環境的 Docker build 連不到網路；改用本機的 Litestream 模擬 `file-account.yml` 的備份與還原，`docs/deploy.md` 的手動還原步驟也照模擬的結果寫。）
4. 「同步與備份」頁：別人只看到自己的用量。

e2e（加在 `sync-light`）：
- 第二個帳號的「同步與備份」頁只顯示自己的用量，沒有 10 GB 進度條。

## Task 5：邀請與管理頁（開放給別人）✅ 2026-11-13

1. `invites` 表；`/api/admin/*`（只有管理者）：邀請、撤銷、帳號清單、停用、恢復。
2. `/invite/<token>`：Google 登入、比對 email、建立帳號（資料庫、檔案資料夾、主機）、handoff。
3. 管理頁 `/admin`（lazy）。
4. 網路設定（照 vm-ops 的步驟）：DNS、cloudflared ingress、Caddy 接受 `*.thinkspace.page`；`docs/deploy.md`。

e2e（新增 `invite`）：
- Paul 在管理頁邀請 `b@example.com`／`b.localhost`，B 打開連結用 Google（假的）登入，進到 `b.localhost` 的空白首頁，是擁有者；建一個白板。
- 用 email 不同的 Google 帳號打開邀請：不建立帳號，邀請還能用。
- 同一個邀請用第二次、過期、撤銷後：同一個錯誤。
- 管理頁停用 B：B 的頁面與 API 變成和不存在一樣的 404；恢復後資料都在。
- 非管理者（B）打開 `/admin`、打 `/api/admin/*`：沒有入口，API 401。

`privacy`（加的）：
- B 登入後打開 Paul 公開的白板：看得到，但是訪客（沒有編輯、沒有 ←）；Paul 隱藏的白板：和不存在一樣。
- B 的 cookie 改送到 Paul 的主機、B 的 API token 打 Paul 的主機、B 的 connector token 打 Paul 的 `/mcp`：一律和沒帶一樣的 401。
- Paul 的主機上用 B 的白板、文章、圖片 id：和不存在一樣。

## Task 6：共用資源的限制 ✅ 2026-11-13

1. 每個帳號的磁碟上限（預設 2 GB，管理頁可改），超過時上傳回 413 `quota_exceeded`，畫面說明。
2. podcast 轉逐字稿全站同時一集，各帳號排隊。

e2e（加在 `accounts`）：
- 把 B 的上限設很小，上傳圖片得到「空間已滿」，Paul 照常能上傳。

## Review 之後 ✅ 2026-11-13

Fable 5.2（effort 高）review 安全、正確性、資料、畫面四個方面，修正與沒改的見設計文件的「Review 之後」。新的測試：別人的瀏覽器拿不到 handoff、連結 Google 的 ticket 在別的瀏覽器沒用、token 改不了登入方式與打不到管理頁、偽造 `X-Forwarded-Host` 的寫入 403、建過的帳號不開成空的、還原不卡住伺服器、同時上傳過不了上限、沒有長度的上傳 411、逐字稿等額度時讓出隊伍；e2e 的 `accounts` 改成在管理頁設上限、帳號頁看「空間」，`invite` 加上沒有備份時的「同步與備份」頁。

## 文件

每個 Task 更新 CLAUDE.md（新的「帳號」一節、隱私的新規則）、`docs/deploy.md`、`docs/cli.md`、`docs/connector.md`、`docs/extension.md`。
