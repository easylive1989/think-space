# 0068. 一個網站一個擁有者

- 狀態：採用
- 日期：2026-12-09
- 相關：設計文件 [2026-12-09-single-owner-design.md](../superpowers/specs/2026-12-09-single-owner-design.md)（[#318](https://github.com/easylive1989/think-space/pull/318)，2026-12-09）

## 背景

repo 要公開，一人一個獨立的 docker，不再在同一個網站邀請別人。

## 決定與做法

**一個網站一個擁有者（2026-12-09，開發者的要求：repo 要公開、一人一個獨立的 docker；六個 task 的 Task 1）：**
- 沒有管理頁、沒有邀請、沒有 `ADMIN_HOST`（設了也不讀）：`/admin`、`/invite/<token>` 是「找不到這個頁面」，`/api/admin/*`、`/api/auth/invite/*` 是 404，設定頁「帳號」沒有「管理帳號」。`GET /api/auth/me` 只回 `{ owner }`（沒有 `admin`、`adminSite`、`adminHost`）。SQLite 的 `invites` 表（`accounts.db`）留著不動、沒有人讀寫。下面「多帳號」寫的依主機分派、`accounts.db`、handoff 都還在（之後的 task 才拿掉），只是網站上沒有辦法再建立別的帳號。
- 擁有者是誰由環境變數決定（`config.ts`）：`OWNER_EMAIL`（要配 Google 登入，不然拒絕啟動）、`OWNER_PASSWORD`（**可以不設**；兩個都沒設拒絕啟動）。`LoginService.finish`：主帳號還沒有連結 Google 帳號時，在主帳號的主機上第一個 `email_verified` 而且 email 等於 `OWNER_EMAIL`（不分大小寫）的 Google 帳號，它的 `sub` 就寫進主帳號（`directory.setGoogle`），之後只認那個 `sub`（同一個 email 的另一個 Google 帳號、之後改 `OWNER_EMAIL` 都進不來）；其他人一律 `/login?error=not_invited`（「這個 Google 帳號不是這個網站的擁有者」）。
- 沒有密碼的網站：`GET /api/auth/options` 的 `password` 是 false（登入頁只有 Google），`POST /api/auth/login` 一律同一個 401 `invalid_password`，`GET /api/auth/google` 的 `canUnlink` 是 false、`DELETE` 是 409 `cannot_unlink`（不然擁有者把自己鎖在外面），`POST /api/auth/google/link` 是 409 `google_only`（Google 是唯一的入口時換成別的 Google 帳號沒有回頭路，偷到 session 的人就能把網站拿走）。設了 `OWNER_EMAIL` 的網站就算有密碼也不能解除連結（解除後同一個 email 下次登入又會認領，等於沒解除），要換 Google 帳號用密碼登入後再「連結」。
- 空間上限：`QUOTA_BYTES`（1 到 2^40 的整數，`QUOTA_MAX_BYTES`；沒設沒有上限）是主帳號的上限（`boot.ts` 的 `quotaOf`），其餘照「多帳號」的「上限與共用的資源」：設定頁「帳號」的「空間」、413 `quota_exceeded`、「空間已滿」，說明寫「要更多空間請聯絡架這個網站的人」。
- e2e：`npm run e2e -w web -- single-owner`（自己開一台只有 `OWNER_EMAIL`、`QUOTA_BYTES=1024` 的伺服器：情境 export 的 `harness`，由 `run.ts` 照著開），沒有管理頁在 `privacy`。設計見 [docs/superpowers/specs/2026-12-09-single-owner-design.md](../superpowers/specs/2026-12-09-single-owner-design.md)，計畫見 [docs/superpowers/plans/2026-12-09-single-owner.md](../superpowers/plans/2026-12-09-single-owner.md)。
