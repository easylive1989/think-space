# 實作計畫：管理頁搬到 admin.thinkspace.page

設計見 [docs/superpowers/specs/2026-11-20-admin-host-design.md](../specs/2026-11-20-admin-host-design.md)。每個 task 都先寫會失敗的測試、看它失敗、再實作。沒設 `ADMIN_HOST` 時一切照舊，所以 task 1–5 各自合併都不會改變正式站，直到 VPS 的 `.env` 加上那一行。

## Task 1：設定 `ADMIN_HOST`

- `server/src/config.ts`：`Config.adminHost: string | null`，經 `hostnameOf` 檢查。
- 拒絕啟動的情況（每個各一個測試，`server/test/config.test.ts`）：
  - 不是主機名稱；
  - 有 `ADMIN_HOST` 卻沒有 `PRIMARY_HOSTS`；
  - `ADMIN_HOST` 也在 `PRIMARY_HOSTS` 裡。
- 沒設時 `adminHost` 是 `null`。

## Task 2：管理主機能走的路徑

- 新的 `server/src/domain/admin-host.ts`：`allowedOnAdminHost(path: string): boolean`，純函式。
- 放行：`/`、`/admin`、`/login`、`/privacy`、`/licenses`；`/assets/` 開頭的；網頁的 icon 與 manifest（照 `static-routes.ts` 實際送的檔名列出）；`/api/auth/` 開頭的；`/api/admin` 與 `/api/admin/` 開頭的。
- 其他一律不行，`/api/health` 例外（它在 site 層，本來就不分主機）。
- 測試（`server/test/domain/admin-host.test.ts`）要擋下這些：
  - 內容 API：`/api/spaces`、`/api/articles/x`、`/api/search`、`/api/files/x/display`、`/api/books`、`/api/export`；
  - 其他入口：`/mcp`、`/.well-known/oauth-authorization-server`、`/api/oauth/token`；
  - 頁面：`/s/x`、`/read`、`/settings`、`/invite/tsi_x`；
  - 刁鑽的路徑：`/adminx`、`/api/adminx`、`/assets/../api/spaces`（先 normalize）、`/API/admin`（大小寫照原樣比，所以擋下）。

## Task 3：主機分派

- `server/src/boot.ts`：`ensurePrimary` 的 `hosts` 是 `[...config.primaryHosts, config.adminHost]`（有設時）。登入主機照舊是 `PRIMARY_HOSTS` 的第一個。
- `server/src/http/site.ts`：`createSite` 多一個 `adminHost?: string`。Host 是它時，`allowedOnAdminHost` 不放行的路徑回和沒有帳號的主機一樣的 404（`no-store`、`nosniff`）；`/` 轉到 `/admin`（302）。
- 測試（`server/test/http/site.test.ts`）：
  - 管理主機的 `/api/spaces` 回 404，而且 body 和未知主機的完全相同；
  - `/api/admin/accounts` 會交給 app；
  - 主帳號主機的路徑都不受影響。
- `login-service` 的測試：`start` 帶 `?host=<管理主機>` 時，可以 handoff 回管理主機（它是主帳號的主機）。

## Task 4：管理 API 與 `/api/auth/me`

- `http/admin-routes.ts`：有 `config.adminHost`、但 `accountHost(c)` 的 `hostnameOf` 不是它時，回同一個 401。
- `http/auth-routes.ts` 的 `/me`：
  - `admin` 只有在「這個主機能用管理頁」時是 true：沒設 `ADMIN_HOST`，或請求就在管理主機上。
  - 擁有者另外拿到 `adminHost: string | null`（主帳號、有設時），訪客與別的帳號是 `null`。
  - `shared` 的型別跟著改。
- 測試：
  - `server/test/http/admin-routes.test.ts`：主帳號主機上帶 session 是 401，管理主機上是 200；沒設 `ADMIN_HOST` 時照舊。
  - `/me` 的三種情況各一個測試。

## Task 5：網頁

- `web/src/auth/auth.tsx`：記 `adminHost`。
- `web/src/App.tsx`：`location.hostname` 等於 `adminHost`，或沒登入時 `/api/auth/me` 說這是管理主機，就只畫管理頁。
  - 判斷方式：在 `/me` 多帶一個不需要登入的 `adminSite: boolean`，訪客也帶。它只說「這個主機是管理主機」，不洩漏任何內容。
  - 這種主機上沒有導覽列（`shell/areas.ts` 的 `shellOf`）；沒登入時是登入頁，登入後回 `/admin`；其他路徑轉到 `/admin`。
- 主帳號的主機上，有 `adminHost` 時 `/admin` 是 `NotFoundPage`。
- `web/src/pages/AccountSection.tsx`：有 `adminHost` 時，「管理帳號」是一行說明，加上連到 `https://<adminHost>/admin` 的連結（開新分頁，要再登入一次）；沒有時照舊。
- 單元測試：`shellOf`、連結的網址。

## Task 6：e2e

- `web/e2e/harness.ts` 設 `ADMIN_HOST=admin.localhost`。
- 有用到管理頁的地方：
  - `fixtures.ts` 的 `inviteAccount` 改在 `admin.localhost` 登入（密碼）再打 `/api/admin/invites`；
  - `accounts.ts` 改在 `admin.localhost` 打開管理頁、登入；
  - `invite.ts` 改在 `admin.localhost` 發邀請；
  - `trial.ts` 先看它怎麼用 `/admin`，照需要改。
- `accounts` 加：
  - `localhost` 的 `/admin` 是「找不到這個頁面」；
  - 設定頁「帳號」連到 `admin.localhost`；
  - `admin.localhost` 的 `/` 進到管理頁。
- `privacy` 加：
  - `admin.localhost` 上帶擁有者的 session 打 `/api/spaces`、`/api/articles`、`/api/search`、`/mcp` 都是 404，和不存在的主機相同；
  - `localhost` 上擁有者打 `/api/admin/accounts` 是 401。
- 跑 `accounts`、`invite`、`google-login`、`privacy`、`trial`、`visitor`；最後跑一次全部 e2e。

## Task 7：文件

- 更新這些文件：
  - `CLAUDE.md`：「多帳號」的管理頁那段、隱私裡的 `/api/admin/*` 那條；
  - `docs/deploy.md`：「管理頁網址」的上線步驟；
  - `deploy/env.example`。
- 隱私權政策頁只說「管理頁看得到什麼」，沒提網址，不用改。

## 最後

- 跑完整的單元測試、typecheck 與部署腳本檢查。
- 請獨立的 reviewer 審整個分支。
- 開 PR，等 Paul 說要合併。
- 合併後 Paul 在 VPS 的 `.env` 加 `ADMIN_HOST=admin.thinkspace.page` 並部署。
