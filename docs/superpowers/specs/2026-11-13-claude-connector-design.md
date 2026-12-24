# Claude connector（MCP）：設計

2026-11-13，Paul 的要求：做一個 Claude 的 connector，讓 Claude（claude.ai 網頁、桌面 App、手機、Claude Code）可以直接使用 Think Space。這份是 **Task 1：OAuth 加只讀工具**，加上同一天 Paul 要的 **Task 2、3：寫入**（閱讀區、白板，見「寫入」）。Google 登入之後另外做，這次不做，但登入的部分不能寫死（見「之後換 Google 登入」）。

## 做什麼

- 網站多一個遠端 MCP server：`https://think.paul-learning.dev/mcp`（Streamable HTTP，無狀態）。Paul 在 Claude 的「設定 → Connectors → 新增自訂 connector」貼這個網址。
- 登入走 OAuth 2.1（MCP 的授權規格）：Claude 自己註冊（DCR，RFC 7591）、PKCE S256、refresh token。授權頁是網站的一頁，要擁有者已登入。
- 讀的工具（`readOnlyHint: true`）結果是擁有者看到的資料；寫的工具只有授權時勾了「也允許修改」的連線能用，沒有刪除。
- 帳號頁列出已連線的 Claude，可以「中斷連線」。

## 誰可以用

- 只有擁有者。拿到 token 的就是擁有者，但 **token 只能用在 `/mcp`**（RFC 8707 的 audience），不能拿去打 `/api/*`。
- `/mcp` 只認 `Authorization: Bearer`：OAuth 發的 access token，或現有的 `THINK_API_TOKEN`（Claude Code 可以直接用 header 接，不用 OAuth）。**不認 cookie**（不讓別的網站借擁有者的 cookie 打 `/mcp`）。
- 沒帶、帶錯、過期、被中斷的 token：一律 401，`WWW-Authenticate: Bearer resource_metadata="<網站>/.well-known/oauth-protected-resource/mcp"`，內容都一樣。訪客拿不到任何資料。
- token 錯誤和 API token 一樣照 IP 限流（一分鐘 5 次錯）。

## OAuth

### 端點

| 用途 | 位置 | 說明 |
| --- | --- | --- |
| Protected Resource Metadata（RFC 9728） | `GET /.well-known/oauth-protected-resource/mcp`（也回 `/.well-known/oauth-protected-resource`） | `resource` 是 `<網站>/mcp`，`authorization_servers` 是 `[<網站>]` |
| Authorization Server Metadata（RFC 8414） | `GET /.well-known/oauth-authorization-server` | `issuer`、各端點、`response_types_supported: ["code"]`、`grant_types_supported: ["authorization_code","refresh_token"]`、`code_challenge_methods_supported: ["S256"]`、`token_endpoint_auth_methods_supported: ["none"]` |
| 註冊（DCR） | `POST /api/oauth/register` | 只收 public client；`redirect_uris` 每個都要在允許清單裡，不然 400 `invalid_redirect_uri` |
| 授權頁 | `GET /oauth/authorize?…`（網站的一頁，React） | 見下面「授權頁」 |
| 授權頁讀請求、允許 | `GET /api/oauth/authorize?…`、`POST /api/oauth/authorize`（只有擁有者，同站） | 檢查請求、發 code |
| 換 token | `POST /api/oauth/token`（`application/x-www-form-urlencoded`，也收 JSON） | `authorization_code`、`refresh_token` |
| 已連線的 Claude | `GET /api/oauth/connections`、`DELETE /api/oauth/connections/<id>`（只有擁有者，訪客同一個 401） | 帳號頁用 |

「網站」（origin）由請求決定：`X-Forwarded-Proto`（沒有就看 `cookieSecure`）加上 `X-Forwarded-Host`／`Host`，和 `same-origin.ts` 一樣。不用另外設定網址。

### 允許的 redirect URI（寫死在 `domain/oauth.ts`）

- `https://claude.ai/api/mcp/auth_callback`、`https://claude.com/api/mcp/auth_callback`（claude.ai、桌面 App、手機）。
- loopback：`http://localhost:<任何 port>/…`、`http://127.0.0.1:<任何 port>/…`（Claude Code、MCP Inspector；RFC 8252）。

其他網址一律不收。這樣就算有人用 DCR 註冊一個叫「Claude」的 client，code 也只會送回 Claude 或你自己的電腦。

### 授權頁（`web/src/pages/AuthorizePage.tsx`，lazy）

1. Claude 把 Paul 的瀏覽器帶到 `/oauth/authorize?response_type=code&client_id&redirect_uri&code_challenge&code_challenge_method=S256&state&resource?&scope?`。
2. 頁面打 `GET /api/oauth/authorize?…`（同樣的參數）：
   - client 不存在、redirect URI 不是它註冊的、不是 S256、`resource` 不是本站的 `/mcp`：頁面直接顯示錯誤，**不轉回去**（不能確定 redirect URI 可信）。
   - 沒登入：頁面寫「先登入 Think Space」，連到 `/login?next=<這一頁>`。登入頁登入後回到 `next`（只收站內路徑）。
   - 都對：顯示「允許 **Claude** 讀取你的 Think Space？」、client 名稱、會回到哪個網站（redirect URI 的 host）、這次能做什麼（只讀：白板、閱讀區、收件匣、新聞、書庫與畫線）、「允許」「拒絕」。
3. 「允許」→ `POST /api/oauth/authorize`（JSON，和 GET 一樣的參數）→ 回 `{ redirect: "<redirect_uri>?code=…&state=…" }`，頁面 `location.assign`。「拒絕」→ 轉回 `?error=access_denied&state=…`。用 JS 轉址是因為網站 CSP 的 `form-action 'self'` 會擋表單轉到 claude.ai。
4. POST 走 `/api/*`，所以 `sameOriginWrites` 擋別站送來的請求；cookie 是 `SameSite=Lax`。網站的 `frame-ancestors 'self'` 讓別站不能把授權頁放進 iframe 騙點。

### code 與 token

- code：隨機 32 bytes，**只存在記憶體**，1 分鐘、只能用一次（第二次用時，那次發出去的 token 也一併作廢）。綁 client、redirect URI、code challenge、resource。伺服器重開就沒了，Claude 會重來。
- access token：`tsa_` 開頭的隨機字串，1 小時；refresh token：`tsr_` 開頭，每次換 token 就換新的（rotation，舊的作廢），一個連線 90 天沒用就失效。資料庫只存 SHA-256。
- 剛被換掉的 refresh token 在 60 秒內再送來（回應掉了重試、兩個請求同時 refresh）照樣換一組新的；60 秒後再出現就當作被偷了，整個連線作廢（OAuth 2.1 §4.3.1）。
- `/mcp` 只收 POST（無狀態，沒有 SSE 串流）：GET、DELETE 回 405，不然 SDK 的 client 會每秒重開一次馬上結束的串流。`/mcp/` 也收。
- 換 token 錯誤照 RFC 6749：`invalid_grant`（code 錯、過期、用過、PKCE 不對、refresh token 無效）、`invalid_client`（client 不存在，Claude 會重新註冊）、`unsupported_grant_type`、`invalid_request`。
- 「登出所有裝置」（`session.epoch` +1）也讓所有連線失效：連線記著建立時的 epoch，不一樣就當作無效。

### SQLite（schema v37）

```sql
CREATE TABLE oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL, connected_at INTEGER);
CREATE TABLE oauth_connections (
  id TEXT PRIMARY KEY, client_id TEXT NOT NULL, epoch INTEGER NOT NULL, scope TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE, access_expires_at INTEGER NOT NULL, refresh_hash TEXT NOT NULL UNIQUE,
  replaced_refresh_hash TEXT UNIQUE, rotated_at INTEGER, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL);
```

- 一次授權是一個連線（connection）。中斷就是刪掉那一列。
- 註冊不用登入，所以有上限：每個 IP 一分鐘 10 次；**從來沒有**連線過、建立超過一天的 client 每小時清掉（連過的留著：中斷連線後 Claude 會用同一個 client id 重新連）（`OAuthService.prune`，跟 `NewsService.prune` 一起跑）。
- 跟著資料庫備份到 R2。token 只存 hash，備份外洩也拿不到可用的 token。

## MCP 工具（Task 1，全部只讀）

用官方的 `@modelcontextprotocol/sdk`（版本固定 1.32.1）的 `McpServer` 加 `WebStandardStreamableHTTPServerTransport`（無狀態：每個請求一個 server），直接呼叫 application service，不經過 HTTP。回傳 JSON 文字，每筆帶網站上的網址，讓 Claude 可以給 Paul 連結。

| 工具 | 內容 | 用到 |
| --- | --- | --- |
| `search` | `query`、`limit?`：白板、卡片、文章、書、畫線，和網站的全域搜尋一樣 | `Searcher.search` |
| `list_spaces` | 所有白板：id、名稱、公開、group、最後修改 | `SpaceService.list` |
| `read_space` | `space`（id 或名稱）、`full?`：每個元素的種類、位置、大小、文字、框、箭頭兩端、提及（和 `think read` 一樣） | `CanvasService.open`、`describeElement`（從 CLI 搬到 `shared/src/space-reading.ts`） |
| `list_folders` | 閱讀區的資料夾：路徑、文章數 | `ReadingService.folders` |
| `list_articles` | `folder?`（id 或路徑）、`unfiled?`：文章與筆記（不含內文） | `ReadingService.listArticles` |
| `read_article` | `article`（id）、`translation?`：標題、資料夾、markdown、提及；要譯文時給譯文 | `ReadingService.readArticle` |
| `lookup` | `ids`：提及 `[[id|…]]` 指到什麼（白板、卡片、文章、書、畫線的摘要） | `RelationsReader.lookup` |
| `list_inbox` | 收件匣的條目 | `FeedService.inbox` |
| `read_news` | `day?`：那天的新聞（預設今天） | `NewsService.day` |
| `list_books` | 書庫：書（含沒有檔案的）、作者、類型、讀到哪 | `BookService.list`（`services.listedBooks`）、`EbookService.list`（`services.books`） |
| `list_highlights` | `doc?`（書或文章 id）：畫線、顏色、出處 | `HighlightService.list`、`recent` |

工具名稱與參數說明寫中文，讓 Claude 知道介面上的「白板」就是 space。

## 之後換 Google 登入

OAuth 這一塊**只問一件事：這個瀏覽器是不是已經以擁有者登入**（`c.get("owner")`，來自 session cookie）。授權頁沒登入時就導到 `/login?next=…`。所以之後換成 Google 登入，只要改登入頁和發 session cookie 的方式，授權頁、token、MCP 都不用動。

## 寫入（Task 2、3）

2026-11-13 Paul 選「授權頁勾選才能寫」：授權頁多一個「也允許修改」（預設不勾）。

- scope：`think`（讀）、`think:write`（寫）。勾了發 `think think:write`，沒勾只有 `think`，不管 Claude 要了什麼（RFC 6749 3.3：發的 scope 寫在 token 回應）。metadata 的 `scopes_supported` 列兩個。連線記著 scope，refresh 不會變多。
- `/mcp` 認證時知道這個 token 能不能寫：OAuth token 看連線的 scope，`THINK_API_TOKEN` 一律可以寫。寫的工具一律列在 `tools/list`，只讀的連線呼叫時回 `isError`：「這個連線只能讀…要修改請中斷連線後重新連、勾也允許修改」，什麼都不改。
- 帳號頁每個連線寫「可讀可寫」或「只能讀」。
- 沒有刪除工具（文章、資料夾、白板、元素都不能刪）。改文章與便利貼一定帶版本：版本不對回衝突、什麼都不改。

| 工具 | 內容 | 用到 |
| --- | --- | --- |
| `create_note` | `title`、`body`（markdown）、`folder?`（id 或路徑）：新增筆記 | `ReadingService.createArticle` |
| `edit_article` | `article`、`version`（`read_article` 給的）、`title?`、`body?`：改標題或內文 | `ReadingService.updateArticle`（`base`，衝突回最新版本） |
| `move_article` | `article`、`folder`（id 或路徑）或 `unfiled: true` | `updateArticle` 的 `folderId`（不檢查版本） |
| `create_folder` | `name`、`parent?` | `ReadingService.createFolder` |
| `save_url` | `url`、`folder?`：伺服器抓網頁存成文章（預設未分類），存過的回那篇與 `alreadySaved: true`；YouTube 影片不收（伺服器只拿得到「YouTube」，要用網站加擴充功能） | `ReadingService.importArticle` |
| `save_inbox_item`、`skip_inbox_item` | 收件匣的條目 id：存到未分類／略過；YouTube 一樣不收 | `FeedService.saveItem`、`skipItem` |
| `create_space` | `name`：新白板（隱藏） | `SpaceService.create` |
| `add_to_space` | `space`、`items`：`sticky`、`rectangle`、`ellipse`、`text`（便利貼、框卡、純文字）、`frame`、`embed`、`arrow`（`from`／`to` 是這次的 `ref` 或既有元素 id）；沒給 `x`、`y` 的依序排在白板內容的右邊；放進框要給位置。一次寫入（atomic） | `SpaceDraft`（從 CLI 的 `Draft` 搬到 `shared/src/space-draft.ts`）＋`CanvasService.save` |
| `update_card` | `space`、`id`、`version`（`read_space` 給的）、`text?`、`color?`（只有便利貼）、`x?`、`y?`、`width?`、`height?`：箭頭跟著改道 | 同上，`base` 用 Claude 給的版本 |

`read_space` 每個元素多帶 `version`，`read_article` 多帶 `version`。

## 不做

- 刪除工具。
- CIMD（Client ID Metadata Documents）：Claude 沒看到 `client_id_metadata_document_supported` 就用 DCR，先不做。
- 訪客用的 connector。

## 測試

單元測試（`server/test/`）：`domain/oauth.ts`（redirect URI、PKCE、token 到期與 rotation）、`OAuthService`、OAuth 路由、`/mcp` 認證與每個工具。

e2e：`npm run e2e -w web -- connector`（Paul 2026-11-13 確認的清單）：

1. 沒帶 token 打 `/mcp` 回 401，`WWW-Authenticate` 指到 resource metadata，metadata 指到 authorization server。
2. 完整 OAuth：註冊 → 授權頁（沒登入先導到登入頁、登入後回來）→ 允許 → 換 token → `tools/list`；refresh token 換新的，舊的不能再用。
3. 密碼錯拿不到 code；PKCE 驗證碼錯、code 重複使用、過期都拿不到 token；不在清單裡的 redirect URI 註冊不了、授權頁不轉回去。
4. `search` 找得到隱藏白板的卡片和文章，和網站上的搜尋一樣。
5. `read_space`、`read_article` 的內容和網站上一致。
6. 帳號頁「中斷連線」與「登出所有裝置」之後，舊 token 都不能用。
7. 寫入（Paul 2026-11-13 確認）：只讀連線呼叫寫入工具被拒、什麼都沒改；新增筆記出現在指定資料夾；用舊版本改文章衝突、原文不變，對的版本成功且網站上看得到；存網址進未分類、再存一次說已存過；收件匣存與略過後條目不在了、存的出現在閱讀區；建白板加便利貼、框、嵌入、箭頭後畫布上看得到，箭頭接在對的卡片；改便利貼文字與位置畫布上看得到，舊版本衝突、內容不變。
8. `privacy` 情境加上：訪客打 `/mcp`（不帶、帶 cookie）一律同一個 401；OAuth access token 不能打 `/api/*`；`/api/oauth/connections` 對訪客同一個 401；訪客與只讀的 token 都不能寫。
