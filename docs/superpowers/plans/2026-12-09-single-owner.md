# 單一擁有者的實例：實作計畫

設計：[docs/superpowers/specs/2026-12-09-single-owner-design.md](../specs/2026-12-09-single-owner-design.md)

1. `config.ts`：`ownerPassword: string | null`、`ownerEmail`、`quotaBytes`，拿掉 `adminHost`（先寫 `config.test.ts`）。
2. `login-service.ts`：`ownerEmail` 的認領，拿掉邀請（先寫 `login-service.test.ts`）。
3. `auth-routes.ts`、`google-routes.ts`：沒有密碼的登入、`options`、`canUnlink`、`DELETE` 409、`/me` 只有 `owner`。
4. `boot.ts`、`workspace.ts`、`app.ts`、`site.ts`：拿掉 admin 與 `adminHost`，`quotaOf` 讀 `QUOTA_BYTES`。
5. 刪 `admin-routes.ts`、`account-admin.ts`、`domain/admin-host.ts`、`domain/invite.ts`、邀請的 repository 與它們的測試。
6. 網頁：刪 `admin/`、`InvitePage`，`auth.tsx`、`App.tsx`、`AccountSection.tsx`、i18n、`PrivacyPage`。
7. e2e：harness 可以帶環境變數與不設密碼；新情境 `single-owner`；刪 `invite`，修 `accounts`、`privacy`、`google-login`。
8. 文件：`CLAUDE.md`、`docs/deploy.md`、`deploy/env.example`。
