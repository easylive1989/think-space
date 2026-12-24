# 單一擁有者的實例：`OWNER_EMAIL`、密碼可以不設、`QUOTA_BYTES`，拿掉管理頁

2026-12-09，Paul 的要求：repo 準備公開；有人想用時 Paul 在自己的 VPS 上替他跑一個完全獨立的容器（自己的 volume、`.env`、
網址），別人也可以拿 repo 自己部署。所以一個實例只有一個擁有者，不需要管理頁與邀請。這是六個 task 的 Task 1。

## 1. 誰是擁有者

- `OWNER_PASSWORD`（照舊）：有設（至少 8 個字）就可以用密碼登入。**可以不設**。
- `OWNER_EMAIL`（新）：擁有者的 Google email。要有 Google 登入（`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`PRIMARY_HOSTS`）。
  擁有者還沒有連結 Google 帳號時，第一個 `email_verified` 而且 email 相同（不分大小寫）的 Google 帳號登入，就把它的 `sub`
  與 email 記成擁有者的（和設定頁「連結 Google 帳號」寫的是同一個地方）。之後只認 `sub`：`OWNER_EMAIL` 不再有作用，
  同一個 email 但不同 `sub` 的帳號進不來。
- 兩個至少要有一個，不然拒絕啟動（`OWNER_PASSWORD or OWNER_EMAIL is required`）。只設 `OWNER_EMAIL` 卻沒有 Google 登入也拒絕啟動。
- 沒有密碼時：`POST /api/auth/login` 一律是和密碼錯誤一樣的 401（照樣限流）；`GET /api/auth/options` 的 `password` 是 false，
  登入頁只有「用 Google 登入」；Google 帳號不能解除連結（`GET /api/auth/google` 的 `canUnlink` 是 false，`DELETE` 回 409
  `cannot_unlink`），不然擁有者會把自己鎖在外面。
- email 不對、沒驗證、或擁有者已經連結別的 Google 帳號：照舊轉到 `/login?error=not_invited`（「這個 Google 帳號不是這個網站的擁有者」），什麼都不寫。

## 2. 空間上限

- `QUOTA_BYTES`（新，正整數，最多 2^40）：這個實例的擁有者的磁碟上限（圖片、書、影片、附件加上資料庫），沿用既有的
  `withinQuota`、`reserveUpload` 與設定頁「空間」。沒設就沒有上限（和以前的主帳號一樣）。
- 「空間」的說明最後一句改成「要更多空間請聯絡架這個網站的人」。

## 3. 拿掉管理頁與邀請

- 拿掉：`/admin`、`/invite/<token>`（網頁）、`/api/admin/*`、`GET /api/auth/invite/<token>`、Google 登入的 `?invite=`、
  `ADMIN_HOST`（`.env` 留著也不讀）、設定頁「帳號」的「管理帳號」、`GET /api/auth/me` 的 `admin`、`adminSite`、`adminHost`
  （現在只有 `{ owner }`）、帳號的「上次使用」。
- `/api/admin/*` 和其他不存在的 API 一樣是 404；`/admin`、`/invite/…` 是「找不到這個頁面」。
- **留著不動**：`accounts.db`（主帳號連結的 Google 帳號在裡面）、它的 `invites` 表（沒有人讀寫，migration 只能往後加）、
  依 Host 分派帳號、別的帳號的資料夾與 R2 前綴。已經沒有任何方法建立別的帳號；這些在多實例的部署工具做好之後的 task 再刪。

## 4. 測試

- 單元：`config`（兩種登入方式、`OWNER_EMAIL` 的前提、`QUOTA_BYTES`）、`login-service`（認領、之後只認 `sub`、email 不對、
  沒驗證、已連結）、`http`（沒有密碼的登入與解除連結、`/api/auth/me`、`/api/admin/*` 404）。
- e2e `single-owner`：設計時和 Paul 確認的九個案例，加上 `/admin`、`/invite/…`、`/api/admin/*`。
- 拿掉：e2e `invite`、`accounts` 裡要靠邀請建立第二個帳號的案例（上限的案例搬到 `single-owner`）、`privacy` 的「別的帳號」。

## 5. Review 之後（2026-12-09）

- 設了 `OWNER_EMAIL` 的網站不能解除 Google 連結，有密碼也一樣（`canUnlink` 是 false、`DELETE /api/auth/google` 409
  `cannot_unlink`）：解除後主帳號又沒有 Google 帳號，同一個 email 下次登入會再認領，解除等於沒做。要換 Google 帳號，
  用密碼登入後再「連結」一次。
- 沒有密碼的網站不能換 Google 帳號（`POST /api/auth/google/link` 409 `google_only`，`/google/linked` 不寫入）：Google
  是唯一的入口，換掉沒有回頭路，偷到 session 的人可以把網站整個拿走。
- 刻意留下、沒有人呼叫的程式：`AccountDirectory` 的 `create`、`setStatus`、`setQuota`、`seen`，repository 對應的方法，
  `Account.isAdmin`、`seenAt`，與 `domain/errors.ts` 裡邀請與管理用的錯誤代碼；和依主機分派一起在之後的 task 刪。
- 少掉的 e2e：`privacy` 的「另一個帳號」與 `accounts` 的別的帳號匯出（沒有辦法再建立第二個帳號）。帳號之間不通
  目前只有伺服器的單元測試（`http-accounts`、`http-account-tokens`、`boot`、`google-login-site`）看著，到依主機分派拿掉為止。

