# 管理頁搬到自己的網址（admin.thinkspace.page）

2026-11-20，Paul 的要求：「管理頁面可以不要塞在 paul.thinkspace.page 嗎？」在三個方案中選了「獨立網址」（另外兩個是「留在原處，藏起入口」與「只在 VPS 本機開」）。

## 目標

- 管理頁（`/admin`）與它的 API（`/api/admin/*`）只在 `ADMIN_HOST`（正式環境是 `admin.thinkspace.page`）上。
- `paul.thinkspace.page`（與 `think.paul-learning.dev`）上沒有管理頁：`/admin` 是「找不到這個頁面」，`/api/admin/*` 和訪客一樣是 401，設定頁「帳號」沒有「管理帳號」。
- `ADMIN_HOST` 上只有管理頁和登入，Paul 的白板、文章、書等內容一律打不到。
- 不用動 DNS、cloudflared、Caddy：`*.thinkspace.page` 的萬用字元已經涵蓋 `admin.thinkspace.page`。

## 不做

- 不另外建一種「管理者帳號」：管理頁照舊屬於主帳號（Paul，`is_admin`），只是換一個網址進去。
- 沒設 `ADMIN_HOST` 時維持現狀（管理頁在主帳號的主機上）。開發、單元測試、大部分 e2e 不用改設定；正式環境設了才搬家。

## 設定

- 新的環境變數 `ADMIN_HOST`（一個主機名稱，經 `hostnameOf` 檢查）。
- 設了 `ADMIN_HOST` 就一定要有 `PRIMARY_HOSTS`，而且兩者不能重複（`config.ts` 拒絕啟動）：沒有 `PRIMARY_HOSTS` 時主帳號接所有主機，「只在管理主機」就沒有意義。
- `deploy/env.example`、`docs/deploy.md` 加上 `ADMIN_HOST=admin.thinkspace.page`。

## 主機分派

- `boot.ts` 把 `ADMIN_HOST` 加進主帳號的主機（`ensurePrimary` 的 `hosts` 放在 `PRIMARY_HOSTS` 後面，所以登入主機照舊是 `PRIMARY_HOSTS` 的第一個）。這樣下面這些不用改就成立：
  - `accountForHost` 把管理主機交給主帳號的 app。
  - Google 登入的 `start?host=admin.thinkspace.page` 是「某個 active 帳號的主機」，可以經過登入主機再 handoff 回管理主機。
  - 邀請時主機填 `admin.thinkspace.page` 會撞到 `host_taken`。`admin` 本來就在 `domain/invite.ts` 的 `RESERVED_HOST_NAMES` 裡，不能被邀請用掉。
  - 管理頁的帳號清單上，Paul 的主機會多列出 `admin.thinkspace.page`。
- `http/site.ts`：管理主機的請求只放行下面這些路徑，其他一律回和不存在的主機一樣的 404（`no-store`）：
  - 頁面：`/`（轉到 `/admin`）、`/admin`、`/login`、`/privacy`、`/licenses`，與網頁的靜態檔（`/assets/*`、icon、manifest）。
  - API：`/api/auth/*`（`me`、`options`、登入、登出、Google 的 `start`／`handoff`）、`/api/admin/*`。
  - 這份清單寫成 domain 的純函式（例如 `domain/admin-host.ts` 的 `allowedOnAdminHost(path)`），用單元測試逐條檢查，含「沒列到的都擋」。
- `http/admin-routes.ts`：設了 `ADMIN_HOST` 時，請求的 Host 不是管理主機就回同一個 401（和訪客、別的帳號一樣）。

## 登入

- session cookie 本來就只屬於那個主機（正式環境是 `__Host-ts_session`，沒有 `Domain`），所以管理主機要自己登入一次；`paul.thinkspace.page` 的登入不會帶進管理主機，反過來也一樣。
- 管理主機上可以用密碼或 Google 登入（主帳號兩個都有）。登入頁登入後回 `/admin`。
- 「登出所有裝置」照舊作用在主帳號的 `session.epoch`，管理主機的 session 也一起失效。
- 好處：`paul.thinkspace.page` 上的問題（例如某個 XSS）不能直接用管理的權限：那個主機已經沒有管理 API，對管理主機的寫入又會被同源檢查（`same-origin.ts` 只看 `Host`）擋下。
- 還擋不住的（review 找到的，記在 `docs/backlog.md`）：那裡的 XSS 可以趁 Paul 開著分頁，用「連結 Google 帳號」把攻擊者的 Google 帳號綁到主帳號，再用它登入管理頁。要擋就得在連結 Google 時再問一次密碼，或只准在管理主機上連結；這次先不做。
- 管理主機上的 `/api/auth/*` 只放行登入用得到的幾條（`me`、`options`、`login`、`logout`、`logout-all`、`google/start`、`handoff`），連結 Google、邀請頁、Google 的 callback 都不在那裡。

## 網頁

- `GET /api/auth/me` 多帶 `adminHost: string | null`（只有擁有者看得到，訪客是 `null`），`admin` 改成「這個主機上可以用管理頁」。
- 在管理主機上，`App.tsx` 只畫管理頁：沒有導覽列、沒有白板與閱讀等路由；沒登入時是登入頁。
- 主帳號的主機上：`/admin` 是 `NotFoundPage`，設定頁「帳號」的「管理帳號」改成一行字與連到 `https://<ADMIN_HOST>/admin` 的連結（要再登入一次），讓 Paul 找得到新的網址。
- 邀請連結照舊在登入主機（`paul.thinkspace.page/invite/…`），因為受邀的人要在那裡用 Google 登入。

## 隱私（`privacy` e2e 加的檢查）

- 管理主機上：`/api/spaces`、`/api/articles`、`/api/search`、`/api/books`、`/mcp`、`/api/files/…` 等，不論有沒有登入，都和不存在的主機一樣是 404。
- 主帳號的主機上：擁有者打 `/api/admin/accounts` 是 401，`/admin` 頁面是「找不到這個頁面」。
- 別的帳號的主機與訪客照舊是 401／404。

## 測試

- 單元：`config`（`ADMIN_HOST` 的檢查）、`allowedOnAdminHost`、`site.ts`（管理主機擋掉內容路徑）、`admin-routes`（主機不對回 401）、`login-service`（`start?host=<管理主機>` 可以 handoff 回去）。
- e2e：`accounts` 情境的 harness 設 `ADMIN_HOST=admin.localhost`：在 `admin.localhost` 用密碼登入看得到帳號清單、`localhost` 上的 `/admin` 找不到、設定頁連到管理主機。`invite` 情境改從 `admin.localhost` 發邀請。

## 上線步驟（給 Paul）

1. VPS 的 `.env` 加 `ADMIN_HOST=admin.thinkspace.page`，部署。
2. Google 登入不用加新的 redirect URI（callback 一律在登入主機）。
3. 打開 `https://admin.thinkspace.page`，登入一次。
