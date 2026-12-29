# 0056. 沒有公開的東西：所有內容只有擁有者看得到

- 狀態：採用（擋在哪裡見 [0129](0129-no-visitor-branches.md)）
- 日期：2026-11-27

## 背景

「讓所有東西都是私人自己可以看到就好」。各功能對訪客的規則見下。

## 決定與做法

- **沒有公開的東西**（2026-11-27，開發者的要求：「讓所有東西都是私人自己可以看到就好」）：白板、文章、書都只有擁有者看得到，沒有公開／隱藏的開關。SQLite 的 `spaces.is_public`、`articles.is_public`、`listed_books.is_public` 欄位留著不動、沒有人讀寫（migration 只能往後加）。

- 訪客打任何擁有者的 API 一律同一個 401（不管東西存不存在）；圖片、影片、互動頁（`/api/files/*`、`/api/videos/*`、`/api/pages/<id>`）一律和不存在的一樣 404。

- 訪客開 `/`、`/search`、`/s/<id>`、`/read*`、`/settings` 只看到 `VisitorLanding`（「這裡的內容只有擁有者看得到」，不打 API），`/embed/<id>` 是「找不到這個白板」。`GET /api/spaces`、`/api/spaces/<id>/elements`、`/revision`、`/api/elements/lookup`、`/api/articles/<id>` 等對訪客一律同一個 401。

- 部落格（2026-11-27 起）：`/api/public/*` 拿掉了（404）。部落格的 build 用一把**只能讀的 API token**（設定頁「API token」選「只能讀」，`api_tokens.read_only`，schema v49）打擁有者的 API 讀「部落格」資料夾與書；只讀 token 打 `/api/*` 的非 GET、HEAD 一律 403 `read_only_token`（`http/app.ts`），`/mcp` 只給只讀的工具。改法見 [docs/blog-read-only-token.md](../blog-read-only-token.md)。

- 圖片與影片：訪客一律拿不到（`files/file-store.ts`、`infrastructure/sqlite/video-store.ts`），和不存在的檔案一樣 404；擁有者與 API token（含只讀的）拿得到。

- 互動頁（2026-11-21）：訪客一律拿不到，和不存在一樣 404；`/api/pages/<id>/info`、上傳對訪客同一個 401。頁面一律在沒有 `allow-same-origin` 的 sandbox 與自己的 CSP 裡，拿不到網站的任何東西、不能連外。

- Excalidraw 素材庫只有擁有者能用：`/api/library` 對訪客一律同一個 401。

- 匯出所有資料（2026-11-18）：`/api/export`、`/api/export/status` 只有擁有者用瀏覽器登入（session cookie）能用，訪客、API token、`THINK_API_TOKEN`、connector 同一個 401；zip 裡沒有任何 token、key、session、OAuth 連線、AI 生成的對話。

- AI key（2026-11-18）：伺服器不存、任何 API 都不回傳；訪客沒有任何 key 的入口、不下載 vault，`/api/settings/ai-keys/*`、`/api/settings/groq*` 對訪客同一個 401；用錯的 key 時錯誤訊息與 API 回應裡不會出現 key。

- 收件匣（2026-11-24）：收件匣裡的文章不進任何文件的 API、搜尋、`lookup`、被提到與匯出；`/api/inbox*`（含 `POST /api/inbox/articles`）對訪客同一個 401；30 天沒放到文件的永久刪除（備份最多 7 天後過期），隱私權政策有寫。

- 文章的版本歷史（2026-12-05）：`/api/articles/<id>/versions*`、`/api/article-history/size` 對訪客一律同一個 401，只讀 token 不能還原（403）。

- 垃圾桶（2026-12-03）：`/api/trash*` 對訪客一律同一個 401，只讀 token 不能還原、永久刪除（403）；打開垃圾桶裡的文章或白板，只有擁有者的 404 帶 `trash`。e2e 在 `trash`。

- 文章的書籤（2026-11-22）：`POST /api/bookmarks/preview` 對訪客一律同一個 401；書籤的圖和文章內文的圖一樣，訪客拿不到，看書籤不連外站。

- AI 生成只有擁有者能用（2026-11-25）：文章與白板的 `/api/articles/<id>/ai*`、`/api/spaces/<id>/ai*`（送出、對話串、刪對話串、停止、復原）、`/api/settings/agent`、`/api/settings/image` 對訪客（不管文章或白板存不存在）一律同一個 401，訪客與試用版沒有入口。

- 書庫與畫線只有擁有者能用：`/api/books*`、`/api/book-categories*`、`/api/highlights*`、`POST /api/spaces/<id>/highlights` 對訪客一律同一個 401；訪客的 `lookup` 是 401，書的封面圖和不存在的檔案一樣 404。

- Claude connector（2026-11-13）：`/mcp` 只認 `Authorization: Bearer`（OAuth 的 access token 或 `THINK_API_TOKEN`），不認 cookie；沒帶、帶錯、過期、中斷的一律同一個 401（帶 `WWW-Authenticate`）。寫入的工具只有授權時勾「也允許修改」的連線（與 `THINK_API_TOKEN`）能用，只讀的連線呼叫時被拒絕、什麼都不改；沒有刪除的工具。改現有的文章與白板是提議，擁有者在網站上同意才寫入（2026-12-02，見「AI 生成」的「connector 與 CLI 也要同意」）；`/api/proposals` 對訪客同一個 401。OAuth 的 access token 只能用在 `/mcp`，打 `/api/*` 和沒帶一樣。`/api/oauth/authorize`、`/api/oauth/connections*` 只有擁有者，訪客同一個 401；`/api/oauth/register`、`/api/oauth/token` 與 `/.well-known/oauth-*` 不用登入、不帶任何內容。

- 一個網站一個擁有者（2026-12-09）：沒有管理頁、沒有邀請，`/api/admin/*`、`/api/auth/invite/*` 對擁有者與訪客同一個 404；`GET /api/auth/me` 只回 `{ owner }`。別的網站簽的 session（別的 `SESSION_SECRET`）和沒帶一樣。未知與停用的主機一律同一個 404。多帳號的底層（依主機分派、`accounts.db`）還在：帳號之間什麼都不通，別的帳號的 cookie、API token、connector token 送到這個主機和沒帶一樣（401），它的白板、文章、圖片 id 和不存在一樣。
