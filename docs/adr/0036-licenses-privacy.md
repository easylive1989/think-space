# 0036. 隱私權政策與開放原始碼授權頁

- 狀態：採用
- 日期：2026-11-14

## 背景

Google 的同意畫面要隱私權政策；收費前要保留各套件的授權聲明。

## 決定與做法

- 隱私權政策（2026-11-14，開發者的要求，Google 的同意畫面要它才能發布成正式版）：`/privacy`（`pages/PrivacyPage.tsx`，lazy），獨立的一頁（擁有者也沒有導覽列，`shell/areas.ts` 的 `shellOf`），任何人都看得到、只打 `/api/auth/me`；訪客的首頁（`VisitorLanding`）、登入頁有連結。內容要和網站做的事一致（Fable review 過）：Google 給的資料留下哪些（`domain/google-login.ts`）、刪除是軟刪除（檔案與 R2 留到刪帳號）、內容會送到哪些服務（Cloudflare、R2、AI 供應商、Groq、Claude connector、瀏覽器直接載入的 YouTube 與外部圖片）、管理頁看得到什麼、刪帳號的步驟（`docs/deploy.md`）；改了這些就要改這頁與上面的日期。e2e 在 `visitor`。

- 開放原始碼授權（2026-11-17，開發者的要求，收費前把 MIT 等授權要求保留的聲明補上）：`/licenses`（`pages/LicensesPage.tsx`，lazy，自己一個 chunk），和 `/privacy` 一樣是獨立的一頁（擁有者也沒有導覽列）、任何人都看得到、只打 `/api/auth/me`；隱私權政策頁與設定頁最下面有連結。套件清單在 build（與 dev、測試）時由 `web/vite-licenses.ts` 的 `collectLicenses` 從 `node_modules` 讀（`virtual:licenses`：web 的 `dependencies` 與它們的 `dependencies`，workspace 自己的套件不列；名稱、版本、授權、授權檔的文字），**不用手動維護**；套件沒附授權檔而且是 MIT 的，用標準 MIT 條文加著作權人（`HOLDERS`：Excalidraw、Radix UI，其他用 `package.json` 的 author）。白板的字型（Excalidraw 附帶的九套，瀏覽器從 esm.sh 載入，網站不放）是手寫的 `pages/font-licenses.ts`，升級 Excalidraw 時要重看。e2e 在 `visitor`。
