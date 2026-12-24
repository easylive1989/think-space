# 0035. 登入與 session

- 狀態：採用（認出是誰在猜密碼的方式，2026-12-24 起見 [0098](0098-no-owner-defaults-trust-proxy.md)）
- 日期：2026-11-13

## 背景

登入、session 與 CSRF 的規則。

## 決定與做法

**登入與 session：** 主帳號（開發者）用密碼或 Google 登入，別的帳號只有 Google（見「多帳號」），session cookie 在 https（`COOKIE_SECURE`，正式環境）是 `__Host-ts_session`、在 http（開發、e2e）是 `ts_session`（2026-11-19：`__Host-` 讓同一個 site 底下別的主機（`*.thinkspace.page`）設不了蓋過它的 cookie；之前登入的瀏覽器帶著舊的 `ts_session`，只在沒有 `__Host-` 的時候照收，收了就換成 `__Host-` 並清掉舊的（`http/app.ts`），登出兩個都清），是無狀態的 HMAC token（`auth/session.ts`：`<到期>.<epoch>.<帳號 id>.<簽章>`，30 天；只認同一個帳號的；多帳號之前的 `<到期>.<epoch>.<簽章>` 只有主帳號照收，到期就沒了）；epoch 存在那個帳號資料庫 `meta` 的 `session.epoch`（`infrastructure/sqlite/session-epoch.ts`），設定頁「帳號」的「登出所有裝置」（`POST /api/auth/logout-all`）把它加一，之前的 token 全部失效。登入限流每個 IP 一分鐘 5 次失敗；全站一分鐘超過 30 次失敗只警告到 log、不鎖（鎖會變成任何人都能把擁有者鎖在外面；`http/auth-routes.ts`）。`/api/*` 的非 GET 請求若帶 `Origin` 而且不是本站或瀏覽器擴充功能，一律 403 `bad_origin`（`http/same-origin.ts`，擋 CSRF；CLI 不帶 Origin、帶 Bearer token 的不檢查）。每個回應都帶 `X-Content-Type-Options: nosniff`（`http/app.ts`、沒有帳號的主機的 404 在 `http/site.ts`）。
