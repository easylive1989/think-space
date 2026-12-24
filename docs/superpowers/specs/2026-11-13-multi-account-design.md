# 多帳號（邀請制、Google 登入、一個帳號一個 SQLite）：設計

2026-11-13，Paul 的要求：把 Think Space 開放給別人用，採邀請制。討論後的方向：**用 Google 登入、email 邀請名單、一個帳號一個 SQLite**。「待決定」的三項都照預設答案做了（見「決定」）。

進度：**Task 1–6 都做了**（Task 2–6 在同一個 PR，一起合併），見最後「Task 1 做了什麼」「Task 2–6 做了什麼」。

## 目標與不做的事

- 每個受邀的人有**自己的** Think Space：白板、閱讀區、收件匣、書庫、新聞、設定、AI key 全部是自己的，和 Paul 的完全分開。
- Paul 現在的網址、資料、CLI、新聞 AI、Chrome 擴充功能、Claude connector、部落格**都不用改設定**。
- 規模：受邀的少數人（幾十個以內）。不做公開註冊、付費、團隊共用同一份資料、帳號之間分享白板。
- 管理者（Paul）**看不到別人的內容**：管理頁只有帳號清單、邀請、停用、用量。

## 為什麼一個帳號一個 SQLite

現在的程式只分「擁有者」與「訪客」（`domain/viewer.ts`），session 不記是誰、30 多張表沒有 `user_id`。比起每張表加 `user_id`：

- 表、查詢、隱私規則幾乎不用改：對一個資料庫來說，擁有者還是一個人；`privacy` e2e 大多照用。
- 帳號之間天生隔離，不會因為少寫一個 `WHERE user_id = ?` 洩漏資料。
- 全站共用的東西自動變成每人一份：AI 與 Groq 的 key（各付各的）、Excalidraw 素材庫、新聞、訂閱、「同一網址只存一次」、檔案的 sha256 去重（不會洩漏別人有沒有傳過同一個檔案）。
- 現有每個資料庫自己的東西照樣是每人一份：`meta` 的 `session.epoch`（登出所有裝置）、`oauth_clients`／`oauth_connections`（connector）。
- 刪帳號是刪一個檔與一個資料夾；匯出、還原一個人也單純。

程式上已經準備好一半：`services.ts` 的 `createServices(db, deps)` 本來就是「給一個資料庫，組出全部的 use case」。

## 怎麼知道是哪個帳號：用網址的主機名稱

**每個帳號一個主機名稱**，請求的 `Host` 決定開哪個資料庫；登入只決定「是不是這個帳號的擁有者」。

- Paul 的帳號：`think.paul-learning.dev`（不變）。
- 別人的帳號：`<名稱>.thinkspace.page`（2026-11-13 Paul 選的網域，在 Cloudflare Registrar 買，每年 10.20 美元；見「網域」）。

為什麼不用路徑（`/u/<名稱>/…`）：

- 存下來的內容裡有絕對路徑：文章的圖片與影片是 `![](/api/files/<id>/display)`、`![](/api/videos/<id>)`，畫布圖片、封面也直接組 `/api/files/…`；前端約 30 個檔案直接寫 `/api/…`。用路徑區分帳號，這些都要改寫，舊內容也要搬。用主機名稱，全部照舊。
- 帳號由網址決定、不是由登入決定：B 登入後打開 Paul 公開的白板，就只是 Paul 那邊的訪客，不會開錯資料庫。
- 每個帳號是不同的 origin：cookie 本來就沒設 `Domain`，只屬於那個主機；`same-origin.ts`、CSP、PWA、localStorage 都自然分開，一個帳號的頁面借不到另一個帳號的 cookie。
- connector 的網址本來就從 `Host` 組（`siteOrigin`），`/mcp` 與 OAuth 不用改。

代價在網路設定（DNS、Cloudflare Tunnel、Caddy 要接受多個主機名稱）與 Google 登入要跨主機（見下面）。

未知的主機一律回 404（和現在的 `not_found` 一樣），不透露有沒有這個帳號。開發與 e2e：`localhost`、`127.0.0.1` 是主帳號，別的帳號用 `<名稱>.localhost`（Chrome 會連到本機）。

## 資料放在哪

- **帳號資料庫** `accounts.db`（新的，放在 `DB_PATH` 旁邊）：
  - `accounts`：`id`、`name`（顯示名稱）、`email`、`google_sub`（唯一，綁這個不綁 email，email 會換）、`is_admin`、`status`（`active`、`disabled`）、`db_path`、`files_dir`、`created_at`。
  - `account_hosts`：`host`（唯一）→ `account_id`；一個帳號可以有多個主機名稱。
  - `invites`：`id`、`email`、`name`、`host`、`token_hash`、`expires_at`（7 天）、`used_at`、`created_at`。
  - `login_handoffs`：跨主機登入用的一次性 code（只在記憶體也可以，見「Google 登入」）。
- **每個帳號的資料庫**：和現在的 `think.db` 一模一樣的 schema，開啟時照樣跑 migration。新帳號放 `data/accounts/<id>/think.db`，檔案在 `data/accounts/<id>/files/`。
- **Paul 的帳號沿用現在的位置**（`data/think.db`、`data/files`），第一次啟動時寫進 `accounts.db`：`db_path`、`files_dir` 指到舊位置、`is_admin = 1`。Paul 的資料不用搬。

## 伺服器怎麼組

- `Workspace`：一個帳號的 `services`、`relations`、`search`、`cards`、`files`、`recover*`，也就是現在 `AppDeps` 裡依資料庫而變的那一半。`createWorkspace(account)` 做的事等於現在 `boot.ts` 裡開資料庫到 `createServices` 那一段。
- `Workspaces`：依帳號開、快取在記憶體。幾十個帳號就全部開著（better-sqlite3 一個連線很小）；以後人多再改成很久沒用就關。
- 全站中介層：`Host` → 帳號 → `c.set("ws", workspace)`、`c.set("account", account)`；再看 cookie 或 token 是不是這個帳號的擁有者，設 `c.set("owner", …)`。停用的帳號：所有請求回和未知主機一樣的 404。
- 所有 route 從 `deps.services` 改成 `c.get("ws").services`（機械式的替換）。`config`、`now`、限流器、parse worker 是全站共用的。
- 背景工作（`boot.ts`）：每 30 分鐘抓 RSS、每小時清新聞與 OAuth、R2 備份，都改成對每個 active 帳號各跑一次，一個帳號失敗不影響其他帳號。
- 全站一起限制的：podcast 轉逐字稿（下載最多 500 MB 暫存檔、吃 CPU）全站同時只跑一集，各帳號排隊；翻譯、白板 AI 各帳號自己跑（用各自的 key）。

## 登入

### session

- token 改成 `<到期>.<epoch>.<帳號 id>.<簽章>`，簽章包含帳號 id，拿 A 的 cookie 改主機去 B 也不會過；epoch 照舊在那個帳號資料庫的 `meta`。舊格式（三段）的 token 視為 Paul 的帳號，到期前照樣有效，所以部署後 Paul 不用重新登入。
- `OWNER_PASSWORD` 只能登入 Paul 的帳號，當 Google 出問題時的備用。別的帳號只有 Google 登入。

### Google 登入

- OpenID Connect、authorization code ＋ PKCE，scope 只要 `openid email profile`（Google 不用審核）。伺服器用 code 直接向 Google 的 token endpoint 換 `id_token`（TLS 直連，照 OIDC 規格可不驗簽章，但仍檢查 `iss`、`aud`、`exp`、`nonce`），拿 `sub`、`email`、`email_verified`。
- Google 的 redirect URI 要逐一登記，所以**只在主帳號的主機收 callback**：`https://think.paul-learning.dev/api/auth/google/callback`。
  1. B 在 `b.thinkspace.page/login` 按「用 Google 登入」→ 轉到主機的 `/api/auth/google/start?host=b.thinkspace.page`（`host` 要在 `account_hosts` 裡，不然 400，避免 open redirect）。
  2. Google 回到主機的 callback → 用 `sub` 找帳號；帳號的主機不是請求的 `host` 就拒絕。
  3. 發一次性的 handoff code（1 分鐘、用一次、只在記憶體）→ 轉到 `https://b.thinkspace.page/api/auth/handoff?code=…` → 在 B 的主機設 cookie。
- 第一次讓 Paul 的帳號用 Google：用密碼登入後，在帳號頁按「連結 Google 帳號」，寫進 `google_sub`。
- 開發與 e2e 用假的 Google（`web/e2e/fake-google.ts`，`GOOGLE_BASE_URL` 只在非 production 讀，和 `ANTHROPIC_BASE_URL` 一樣），**永遠不打到 Google**。
- 設定：`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`（VPS 的 `.env`）；沒設就沒有 Google 登入，網站照舊只有密碼。
- 從主畫面打開的 PWA：iOS 有時會把 Google 登入開到 Safari；handoff 之後的 cookie 在 Safari，不在 PWA。要實測，最差的情況是 PWA 裡「在 Safari 登入後再回來」行不通，就在 PWA 裡用同一個視窗走完流程（不開新分頁）。

### 邀請

- 管理頁 `/admin`（只有 `is_admin` 的帳號，其他人與訪客同一個 401／不顯示）：輸入對方的 email、名稱、主機名稱 → 產生邀請連結 `https://think.paul-learning.dev/invite/<token>`（只存 hash，7 天，用一次）。網站**不寄信**，Paul 自己傳連結（不用接 email 服務）。
- 對方打開連結 → 用 Google 登入 → `email_verified` 而且 email 和邀請的一樣（不分大小寫）才建立帳號：新的資料庫與檔案資料夾、`account_hosts`、`google_sub` → handoff 到他的主機。email 不對：顯示「這個邀請是給 <遮住的 email> 的」，邀請不作廢。
- 管理頁也列出帳號（名稱、email、主機、建立時間、上次使用、用量）、未用的邀請（可撤銷）、停用與恢復帳號（停用：馬上登不進、訪客看不到、背景工作跳過，資料留著）。刪帳號先不做（要刪時手動）。

## CLI、Claude connector、Chrome 擴充功能

- **CLI**：程式不用改，`think login` 填自己帳號的網址與 token。新增「每個帳號自己的 API token」：帳號頁產生、列出、撤銷，存在那個帳號資料庫的新表（只存 SHA-256），可以有多把（CLI、新聞 AI 各一把）。`THINK_API_TOKEN` 照舊代表 Paul 的帳號，只在 Paul 的主機有效。
- **Claude connector**：不用改。`/mcp`、`/.well-known/*`、`/api/oauth/*` 照請求的主機走那個帳號的資料庫；每個人在自己的 Claude 加自己的網址。授權頁本來就只問「這個瀏覽器是不是擁有者」。
- **Chrome 擴充功能**：選項頁本來就能填網站網址（`serverOrigin`），`optional_host_permissions` 也已經有 `https://*/*`，填自己的網址時 Chrome 會請使用者允許。要確認 YouTube 逐字稿與收件匣的 bridge 在別的主機也正常。
- **部落格**：讀 `think.paul-learning.dev/api/public/*`，不變。

## 備份（R2）

- 一個 bucket，每個帳號一個前綴：Paul 照舊（`db/`、`snapshots/`、`files/`），新帳號 `accounts/<id>/think.db/`（Litestream）、`accounts/<id>/files/`、`snapshots/accounts/<id>/`（放在 `snapshots/` 底下才吃得到同一條 30 天的 lifecycle rule）；`accounts.db` 在 `accounts.db/`。
- Litestream 0.5.17：用它的「整個資料夾」（`dir` ＋ `pattern` ＋ `watch`）備份 `data/accounts/`，Paul 的 `think.db` 照舊一筆。已驗證這個版本支援，新帳號的資料庫一建立就開始備份，不用重寫設定。
- `BackupService` 每個帳號一份（各自的 `file_backups`、每日快照、還原測試）。啟動時帳號的資料庫不存在就從 R2 還原，檔案不見就從 R2 補，和現在一樣。
- 用量：「同步與備份」頁照舊顯示 R2 整體用量給 Paul；別人的頁面只顯示自己前綴的用量，不顯示 10 GB 的進度條（那是 Paul 的帳單）。
- Litestream 每個資料庫都會定時列 R2（Class A 操作），帳號多時免費額度用得快，要在管理頁或 `deploy.sh status` 看得到。

## 隱私（`privacy` e2e 要加的）

- B 的 cookie 在 A 的主機是訪客；B 的 API token、connector token 在 A 的主機一律和沒帶一樣（401）。
- 未知主機、停用的帳號：所有 API 回同一個 404，和不存在一樣。
- 訪客從 A 的主機拿不到 B 的任何東西（白板、文章、圖片、影片）：id 就算對也是 404／`private`。
- `/admin` 與 `/api/admin/*`：非管理者與訪客同一個 401，畫面不顯示入口。
- 邀請連結：錯的、過期的、用過的 token 回同一個錯誤。

## 效能

- 每個請求多一次 `Host` → 帳號的查詢（記憶體裡的 map，帳號變動時更新），不打資料庫。
- 現有的效能目標（500 元素 1 秒、60fps…）都在一個資料庫裡，不受影響；`perf` e2e 照跑。
- VPS 的 CPU、記憶體、磁碟是大家共用的：每個帳號有磁碟上限（見「決定」2）。

## 網域（2026-11-13 決定）

- 別人的帳號在 `thinkspace.page` 底下：`<名稱>.thinkspace.page`。Paul 的帳號照舊 `think.paul-learning.dev`，之後也可以加 `paul.thinkspace.page`（一個帳號可以有多個主機名稱）。
- 在 Cloudflare Registrar 買（照成本賣，每年 10.20 美元、續約同價；DNS、Tunnel 都在同一個帳號）。Cloudflare 的免費憑證涵蓋 `*.thinkspace.page`。
- `.page` 是 Google 的網域，瀏覽器強制 HTTPS（HSTS preload），我們本來就只走 HTTPS。
- 比較過的：`<名稱>.think.paul-learning.dev` 是兩層子網域，免費憑證不涵蓋（Advanced Certificate Manager 每月約 10 美元）；`thinkspace.com`、`.app`、`.dev` 等都被註冊了；`.fyi` 每年 5.20 美元但意思不貼切；其他家的 `.page` 最多一年便宜約 1 美元。
- 和 GitHub Pages 用 `github.io` 一樣，使用者的網站放在和 Paul 個人網域分開的網域。

## 決定（2026-11-13，照預設答案）

1. **用主機名稱區分帳號**，不用路徑 `/u/<名稱>/…`。理由見上面。
2. **每個帳號的磁碟上限**：2 GB（圖片、書、影片加上資料庫檔），到了就不能再上傳；管理頁可以改單一帳號的上限。主帳號沒有上限。
3. **新聞看板給別人**：導覽列照樣有，一週都沒有新聞時看板說明怎麼用 API token 與 `think news post` 設（不另外做開關）。

## Task 1 做了什麼（2026-11-13）

- `accounts.db` 先只有 `accounts`（id、名稱、`is_admin`、`status`、`db_path`、`files_dir`、`created_at`）與 `account_hosts`；`email`、`google_sub` 等 Task 2 再加（migration 只往後加）。
- 主帳號的 id 固定是 `primary`，每次啟動照設定（`DB_PATH`、`FILES_DIR`、`PRIMARY_HOSTS`）寫回，所以 `accounts.db` 掉了也能重建，Task 4 之前不用備份它。
- **沒設 `PRIMARY_HOSTS` 時主帳號接所有別的帳號沒有的主機**（不用改 `.env` 就能上線，行為和以前一樣）；設了才會讓沒登記的主機 404。`*.thinkspace.page` 指過來之前一定要設。
- 每個帳號一個完整的 Hono app（`workspace.ts`），`http/site.ts` 依主機分派；route 與 use case 都沒改。登入限流、API token 的限流是每個帳號各自一份。
- `/api/health` 由 site 回答、不分主機（容器的健康檢查打 `127.0.0.1`），只檢查 `accounts.db` 與主帳號；`deploy.sh` 對外的檢查改打 `/api/auth/me`，才會經過依主機分派。
- 帳號只看 `Host`，不看 `X-Forwarded-Host`（client 能自己帶，也不在 Cloudflare 快取的 key 裡，會讓別人把一個主機的回應放進另一個主機的快取）。沒有帳號的主機回 `no-store` 的 404；停用的帳號的主機也是 404，不會落到主帳號。
- 主帳號一定要打得開，伺服器才啟動；別的帳號打不開只寫 log，那個主機回 500，背景工作跳過它。有別的帳號卻沒設 `PRIMARY_HOSTS` 時啟動會在 log 警告。
- 只有主帳號收：密碼、`THINK_API_TOKEN`、多帳號之前的 session token（`<到期>.<epoch>.<簽章>`）。新的 token 是 `<到期>.<epoch>.<帳號 id>.<簽章>`。

## Task 2–6 做了什麼（2026-11-13）

- **Google 登入**（`application/login-service.ts`、`domain/google-login.ts`）：照上面「Google 登入」做。state 綁在 `ts_google` cookie（path `/api/auth/google`、10 分鐘），只有開始的瀏覽器能完成；id_token 檢查 `iss`、`aud`、`exp`、`nonce`、`email_verified`，用 `sub` 找帳號。連結 Google 用一次性的 ticket（5 分鐘）。登入頁問 `GET /api/auth/options` 這個主機有哪些登入方式。
- **API token**：每個帳號資料庫的 `api_tokens`（schema v38），`tsk_` 開頭、只存 SHA-256；`/api/*` 與 `/mcp`（可寫）都收。
- **備份**：`deploy/litestream/r2.yml` 多了 `accounts.db` 與 `accounts/` 資料夾；`BackupService` 經 `account-object-store.ts` 只看得到自己的前綴；別的帳號的資料庫不在磁碟上時先用 `r2-account.yml` 從 R2 還原，還原失敗就不打開（不會開成空的、再被當成新的備份蓋掉）。
- **邀請**（`domain/invite.ts`、`application/account-admin.ts`）：`accounts.db` v3 多了 `invites` 與帳號的 `seen_at`、`quota_bytes`。token `tsi_` 開頭、只存 SHA-256、7 天、一次。邀請的順序檢查：email、名稱、主機、`PRIMARY_HOSTS` 有沒有設（沒設時新帳號會被主帳號搶走主機，所以不准邀請）、主機是不是別的帳號或等待中的邀請的、email 是不是已經有帳號；沒有 Google 登入也不准邀請。接受邀請時建立帳號與標成用過在同一個 transaction。用過、撤銷、過期、不存在的邀請是同一個 404。
- **管理頁**（`/admin`、`/api/admin/*`）：只有 `is_admin` 帳號的擁有者；別的帳號的擁有者與訪客同一個 401，畫面是「找不到這個頁面」。只列誰、在哪、用多少，沒有內容。主帳號不能停用。
- **上限**（`http/quota.ts`）：在 owner 檢查之後，所以訪客看不出上限的狀態；用量是 `files`、`books`、`videos` 的 bytes 加上資料庫檔與 `-wal`。擋圖片、影片、電子書、封面、白板 AI 的上傳（413 `quota_exceeded`，畫面「空間已滿」）；打字、存網址不擋。
- **逐字稿**：`TranscriptionLine` 全站一條，各帳號的 `TranscriptionService` 共用。
- **e2e**：`google-login`（1–6）、`accounts`（7、8、18）、`sync-light`（9）、`invite`（10–14）、`privacy`（15–17）。
- **沒做的**：刪帳號（要刪時手動）、寄信、Litestream 的 R2 操作次數放在管理頁（帳號多了再說）、iOS PWA 的 Google 登入實測（要等正式環境設好 Google 才能測）。

## Review 之後（2026-11-13，Fable 5.2 effort 高，四個方面：安全、正確性、資料、畫面）

兩個高的、其他中低的都改了；CLAUDE.md「多帳號」的「Review 之後」是現在的規則。

- **安全：**
  - （高）沒設 `PRIMARY_HOSTS` 時主帳號接所有主機，`?host=` 可以是任何名字，handoff 會送到攻擊者的主機。現在 `GOOGLE_CLIENT_ID` 一定要配 `PRIMARY_HOSTS`（不然拒絕啟動），而且只送到帳號**有登記名字**的主機。
  - handoff 綁開始登入的瀏覽器（`ts_bind` cookie，雜湊跟著到登入主機）：被騙點了別人的登入連結也拿不到他的 session。邀請的第一次登入沒有 bind（新帳號的主機還沒有 cookie），code 只有一分鐘、一次，接受這個風險。
  - 「連結 Google 帳號」在帳號的主機上完成，要擁有者的 session：連結傳給別人也綁不到他的 Google 帳號。
  - API token（含 `THINK_API_TOKEN`）不能改登入方式：連結／解除 Google、新增／撤銷 token、登出所有裝置、管理頁的 API 要 session cookie（`requireSession`）。偷到 token 的人不能把自己的 Google 綁上去、不能撤銷擁有者的 token。
  - 寫入的 Origin 檢查與 OAuth 的 metadata 只看 `Host`（`*.thinkspace.page` 對瀏覽器是同一個 site，`SameSite` 擋不住帳號之間的 CSRF）。
  - `/api/auth/google/start` 限流（每 IP 一分鐘 30 次）。
- **正確性：**
  - （高）別的帳號的資料庫從 R2 還原是同步的 `execFileSync`，會卡住整台伺服器（Paul 的也是）最多數分鐘。現在在背景、非同步（5 分鐘上限），只有那個主機的請求等它；打不開的一分鐘內不再試。
  - 管理頁一次改狀態與上限時先全部檢查再寫（400 什麼都不改）；停用帳號時停掉它的逐字稿；`seen` 寫不進去只寫 log、不讓請求失敗。
  - 逐字稿的全站隊伍在等自己帳號的 Groq 額度時讓出，別的帳號不用跟著等。
- **資料：**
  - `accounts.db` v4 的 `db_made_at`：資料庫建過的帳號不在磁碟上、R2 又沒有備份時不開成空的（不然空的資料庫會被 Litestream 當成新的備份）。
  - 帳號的資料夾一律是 `<accounts>/<id>/`，id 要符合格式，不照 `accounts.db` 記的路徑。
  - 上限：沒有 `Content-Length` 的上傳回 411；進行中的上傳算進用量（同時送幾個也過不了上限）；每個帳號同時最多 256 MB；白板 AI 只有附圖時才看上限。
  - 管理頁的帳號旁邊寫「打不開」與「備份有問題」，看用量不會打開帳號；`deploy.sh` 對外的檢查失敗時換回上一版。
- **畫面：** 邀請頁連不上伺服器和連結失效分開說，並提醒 LINE 等 App 內建的瀏覽器不能用 Google 登入；管理頁複製失敗時選起來讓人手動複製、預覽完整的網址、說主機之後不能改；登入頁「不是擁有者」的說明；帳號頁「空間」；「同步與備份」頁在沒有備份時明講；「空間已滿」說要找誰。
- **沒改的：** cookie 的 `__Host-` 前綴（要改 path 與所有讀寫的地方，下次）、其他帳號的備份問題讓 Paul 的同步 icon 變紅（改在管理頁看）、打字與存網址不算進上限、Google 登入失敗落在已經失效的 state 時的畫面。
