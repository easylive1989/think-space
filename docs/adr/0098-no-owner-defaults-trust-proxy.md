# 0098. 程式不帶任何人的網址與名字；限流只在 `TRUST_PROXY` 時看 `X-Forwarded-For`

- 狀態：採用
- 日期：2026-12-24
- 相關：[0035](0035-login-session.md)（登入與 session）、[0033](0033-claude-connector.md)（connector）

## 背景

專案準備開源，之前的程式假設只有一個網站、前面一定有共用的 Caddy。別人自己架時會出兩種問題：

- CLI 與瀏覽器擴充功能預設連開發者的網站，抓網頁的 User-Agent 帶著開發者的網址，connector 給 AI 的說明把擁有者叫成開發者的名字。
- 登入、API token、Google 登入、connector 註冊的限流都用 `X-Forwarded-For` 的最後一項認人。伺服器直接對外時這個 header 是訪客自己寫的，每猜一次換一個值就沒有限制。

## 決定與做法

- **`TRUST_PROXY`**（`server/src/config.ts`）：只有 `true` 時，`clientKey`（`http/auth-routes.ts`）才看 `X-Forwarded-For` 的最後一項；沒設或 `false` 用連線本身的 IP，header 不見時也是。其他的值拒絕啟動：打錯字被當成「沒有」時，代理後面的所有訪客會共用一個限流額度，任何人都能把擁有者鎖在外面。
- **沒設的也要說**：沒有 `TRUST_PROXY=true` 卻收到 `X-Forwarded-For` 時，log 寫一次警告（`boot.ts`）。只寫不擋：沒有代理時訪客也能自己送這個 header。
- **IPv6 以 /64 計**（`auth/visitor-address.ts`）：一個人至少拿到一整段 /64，用完整位址算的話每猜一次換一個就沒有限制。`::ffff:a.b.c.d` 還原成 IPv4。
- **正式環境寫在 compose 檔，不在 `.env`**：`deploy/compose.yml` 與 `compose.instance.yml` 的容器一定在 Caddy 後面，部署腳本每次都送這兩個檔案，所以已經有的 `.env` 不用改。
- **沒有設定網址時 CLI 不猜**：沒有 `think login` 存的網址、也沒有 `THINK_URL` 時說怎麼設定，不送出任何請求（token 也就不會送到別人的網站）。
- **擴充功能也沒有預設網址**（0.6.0）：選項是空的，沒填時 popup 說「還沒設定網站」並連到選項，不讀頁面也不送請求，`bridge.js` 不放在任何網站。manifest 一開始只要 YouTube 的權限，網站的權限在選項按「儲存」時才要；權限給了（`permissions.onAdded`）就重新放橋。已經在用的人要到選項存一次網址。
- **User-Agent 只說是 Think Space**，不帶網址：擁有者的網址也不該告訴每一個他存過的網站。
- **給 AI 的說明一律寫「使用者」**，新資料庫的主帳號名稱是 `owner`（已經有的不改）。
- **`htmlparser2` 用 `overrides` 固定到 12**：linkedom 還停在 10，帶著有漏洞的 domutils 3。linkedom 升級後就可以拿掉。
- 測試：`server/test/http-client-address.test.ts`（有沒有代理各算誰的、IPv6）、`boot.test.ts`（真的連線、警告只寫一次）、`deploy/test-deploy.sh`（兩個 compose 檔都有 `TRUST_PROXY`）、`config.test.ts`、`http-mcp.test.ts`（說明裡沒有名字與網址）、`cli/test/cli.test.ts`（沒有網址時什麼都不送）、`web/test/extension.test.ts` 與 e2e `clipper`（擴充功能還沒設定時）。
- e2e 的 `vite preview` 加 `--bypass-lock`：這次升級到的 Vite 8.4.6 同一個專案只准一個 preview，好幾組 e2e 同時跑會起不來。
