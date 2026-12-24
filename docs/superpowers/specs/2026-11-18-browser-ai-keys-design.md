# AI key 只存在瀏覽器（2026-11-18，Paul 的要求）

## 目標

使用者的 AI API key（Claude、OpenAI、Gemini、Groq）**不再存在伺服器**：不在任何帳號的 SQLite、不在 R2 的備份、管理者也碰不到。key 加密存在瀏覽器，要用時隨請求送到伺服器，伺服器只在記憶體用到那個工作結束，從不寫進資料庫、檔案或 log。

## 取捨（已和 Paul 確認）

- 伺服器要呼叫供應商，一定拿得到明文 key；換到的是「靜態資料裡沒有 key」（SQLite、R2、管理者），不是傳輸上的保護（本來就是 HTTPS）。
- 瀏覽器的加密：WebCrypto 產生一把**不能匯出**（`extractable: false`）的 AES-GCM 金鑰，和密文一起存在 IndexedDB。只擋得住隨手翻瀏覽器的檔案看到明文；拷貝整個瀏覽器資料夾、或在網站上跑的惡意 script 都解得開。說明與隱私權政策照這個程度寫，不誇大。存 key 時呼叫 `navigator.storage.persist()`（Safari 7 天沒互動會清 IndexedDB；加到主畫面的 app 不受影響），設定頁說明。
- 每個瀏覽器各自輸入（iOS「加到主畫面」的 app 和 Safari 分開）；清掉網站資料就沒了。儲存是依 origin，所以每個帳號的主機各自一份（主帳號的 `paul.thinkspace.page` 與 `think.paul-learning.dev` 也各一份）。
- 背景工作（翻譯、白板 AI、逐字稿）開始時把 key 帶進工作，放在記憶體直到工作結束（成功、失敗、取消），所以關分頁照樣跑完；伺服器重新啟動時跑著的工作失敗（白板 AI 本來就是 `interrupted`）。逐字稿等 Groq 額度與排全站隊伍時 key 在記憶體裡等（`BUSY_RETRIES` 次、每次最多 65 分鐘，可能好幾個小時）；失敗後「再試一次」重新送 key。停用帳號時，翻譯、白板 AI 和逐字稿一起停（現在只停逐字稿），key 跟著丟掉。
- CLI 的 `think article translate` 從環境變數 `THINK_ANTHROPIC_KEY`、`THINK_OPENAI_KEY`、`THINK_GOOGLE_KEY` 讀 key 一起送；沒有需要的那把就照伺服器回的 `no_api_key` 說明要設哪個環境變數（Paul 同意）。
- 升級時刪掉資料庫裡現有的 key（每個帳號；Paul 同意），使用者在設定頁重輸。刪不乾淨的地方：以前換 key 留在空頁的舊值、WAL 裡的舊 frame、R2 `db/` 的 Litestream 7 天時間點還原、本機的 file replica、R2 30 天的每日快照。這些等它們自然過期；**真正的補救是到供應商那邊換一把新 key**，設定頁在升級後提示一次（「以前存在伺服器的 key 已刪除，建議到供應商換一把新的再輸入」），隱私權政策也寫。
- 按「登出」時先清掉這個瀏覽器的 key 再打 API（API 失敗也清）。session 過期或別台「登出所有裝置」不清（不然每 30 天要重輸一次；沒登入時 key 也用不到，因為這些 API 只有擁有者）。

## 傳送方式

- 每家一個 header：`X-Think-Key-Anthropic`、`X-Think-Key-OpenAI`、`X-Think-Key-Google`、`X-Think-Key-Groq`（名稱定義在 `shared/src/ai-providers.ts` 的 `AI_KEY_HEADERS`，供應商 id 加上 `groq`：`KeyOwner = AiProvider | "groq"`）。
- 只有會用到 key 的請求帶，而且**只帶用得到的那幾把**：瀏覽器從 `GET /api/settings/ai`、`/assistant`、`/groq` 知道選的供應商與模型（翻譯帶翻譯供應商那把；白板 AI 帶白板 AI 供應商那把；逐字稿帶轉文字那把（Groq 或 OpenAI）加上整理用的翻譯供應商那把）。伺服器照舊自己挑，多的不碰：
  - `POST /api/articles/<id>/translate`
  - `POST /api/spaces/<id>/ai`
  - `POST /api/articles/<id>/transcribe`（含「再試一次」）
  - 試 key：`POST /api/settings/ai-keys/<provider>/check`、`POST /api/settings/groq/check`（body 是 `{ apiKey }`，照舊；試完**什麼都不存**）
  - CLI 的 `translateArticle`
- 其他請求一律不帶（`web/src/api/client.ts` 只在這幾個呼叫加 header）。

## 伺服器

- 拿掉 `AiKeysStore`、`SpeechSettingsStore` 的 key、`meta` 的 `ai.apiKey`、`openai.apiKey`、`google.apiKey`、`groq.apiKey` 讀寫。
- `http/` 的 `requestKeys(c)` 從 header 讀成 `RequestKeys = Partial<Record<KeyOwner, string>>`（trim、空字串當沒有、每把最多 512 字，超過 400 `invalid_body`），傳給 use case；use case 不知道 HTTP。
- `AiChoiceService.forRunning(keys)`、`SpeechSettingsService.forTranscribing(keys)` 從傳進來的 key 挑；沒有照舊丟 `no_api_key`、`no_groq_key`、`no_openai_key`（409）。
- `TranslationService.start(id, keys)`、`AiJobService.start(..., keys)`、`TranscriptionService.start(id, keys)`：開始時就挑好 `AiConfig`／`SpeechSettings`（沒有 key 馬上 409，不排進隊伍）。白板 AI 要在 `AiJobService.start` 的 `jobs.add` **之前**挑好（現在是 `AssistantService` 跑的時候才 `forRunning()`，結果是一則 failed 訊息），`AssistantService.ask` 改成收 config。存在那個工作的記憶體物件裡；工作結束時丟掉。逐字稿整理用的 AI 翻譯供應商、模型與 key 也在開始時一起定住（現在是轉完才讀，`transcription-service.ts` 的 `organize`；沒有 key 就照舊不整理）。24 小時保留的段落不帶 key。
- 錯誤的遮蔽：白板 AI 的 `detail`（會寫進 `ai_jobs`）、翻譯與逐字稿的錯誤訊息，都遮掉**請求帶來的每一把** key，不只用到的那把。check 路由接住所有錯誤、只回 `invalid_key`，不 `console.error` 整個 SDK error。
- 設定 API：
  - `GET /api/settings/ai-keys`、`PUT`、`DELETE /api/settings/ai-keys/<provider>` 拿掉，換成 `POST /api/settings/ai-keys/<provider>/check`（200 `{ ok: true }`；不行 400 `invalid_key`）。
  - `GET /api/settings/ai`、`/assistant` 的 `configured` 拿掉（伺服器不知道），畫面自己用瀏覽器的 key 算。
  - `GET /api/settings/groq` 不帶 `configured`、`keyHint`、`openaiConfigured`；`PUT /api/settings/groq` 只收 `model`；`DELETE /api/settings/groq/key` 拿掉；新增 `POST /api/settings/groq/check`。
  - 都只有擁有者，訪客同一個 401（照舊）。
- 升級：**每次開資料庫**都刪掉 `meta` 的四個 key（和 `turnTextCardsIntoStickies`、`bringOverPassages` 同一個做法），因為部署失敗回滾到舊版時，舊版設定頁會再把 key 寫回去；刪的時候開 `PRAGMA secure_delete = ON`。停用的帳號也要刪：啟動時對停用帳號的資料庫檔跑一次同樣的刪除（不開成 workspace）。不需要新的 schema 版本。
- log：`X-Think-Key-*` 不進任何 log（`docs/deploy.md` 註明：Caddy 開 access log 會記下這些 header）；供應商錯誤的 `detail` 照舊遮掉 key（確認這些地方用的是請求帶來的 key）。單元測試確認 log 與錯誤回應裡沒有 key。

## 瀏覽器

- `web/src/settings/ai-key-vault.ts`：IndexedDB `think-ai-keys`（object store `vault`），`getKeys(): Promise<RequestKeys>`、`setKey(owner, key)`、`removeKey(owner)`、`clearKeys()`、`hintOf(owner)`；金鑰第一次用時產生（`crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, …)`），每把 key 各自一個隨機 12 bytes 的 iv。IndexedDB 不能用（隱私模式等）時回空的並在設定頁說「這個瀏覽器不能存 key」。
- 設定頁「AI」區塊、「Podcast 逐字稿」：輸入 key → 先打 `…/check`，成功才存進 vault；顯示「存在這個瀏覽器 · …末四碼」與「拿掉」；說明「key 只存在這個瀏覽器，其他裝置要各自輸入」。模型選單裡「還沒設 key」改成看瀏覽器的 key。
- 翻譯、白板 AI、產生逐字稿與再試一次：送出前從 vault 拿 key 加到 header；伺服器回 `no_api_key`／`no_groq_key`／`no_openai_key` 時寫「這台裝置還沒設 key」並連到 `/settings`。
- 按「登出」時先 `clearKeys()` 再打 API。
- vault 只在設定頁與送出工作時 dynamic import，畫布、訪客頁不下載。
- 訪客不載入 vault、沒有入口（照舊）。

## 文件

- `CLAUDE.md` 的「AI 供應商」「Podcast」「AI 翻譯」與隱私段落、`docs/cli.md`（環境變數）、隱私權政策頁（`PrivacyPage.tsx`：key 不再存在伺服器，改成存在瀏覽器、只在用的時候送到伺服器，加密的實際程度，建議換 key，更新日期）、`skills/think-space-translate/SKILL.md`、`cli/src/commands.ts` 的指令說明、`docs/deploy.md`（access log）。

## e2e（Paul 2026-11-18 確認）

1. 設定頁輸入 key：試過能用後只存在這個瀏覽器，重新整理後還在（顯示末幾碼）；伺服器的任何 API 都沒有這把 key。
2. 打錯的 key：試的時候被拒絕，瀏覽器也不存。
3. 用瀏覽器的 key 翻譯文章：假的 Claude 收到的是這把 key，翻譯成功。
4. 換一個瀏覽器（新的 browser context）：沒有 key，翻譯、白板 AI、產生逐字稿都說「這台裝置還沒設 key」並連到設定頁。
5. 白板 AI 用瀏覽器的 key 開始後關掉分頁，工作照樣跑完，下次打開會放上白板。
6. Podcast 逐字稿用瀏覽器的 Groq key 與 OpenAI key 各轉一次；失敗後「再試一次」會重送 key 並接著轉。
7. 在設定頁拿掉 key 後，各功能都回到「還沒設 key」。
8. 隱私：訪客沒有任何 key 的入口；用錯的 key 時錯誤訊息與 API 回應裡都不會出現 key。

升級刪 key、log 不印 key 用單元測試。既有用到 key 的 e2e（`translate`、`ai-canvas`、`ai-providers`、`podcast`、`privacy` 等）改成在瀏覽器設 key。

## 實作後的補充（和上面不同或上面沒寫的地方）

- **「建議換 key」提示怎麼知道要出現**：刪舊 key 時真的刪到東西，就在 `meta` 記 `ai.keysRemovedAt`（時間，不是 key）；`GET /api/settings/ai-keys/removed` 回 `{ removedAt }`（只有擁有者，訪客同一個 401），設定頁有值而且這台裝置沒看過（localStorage `think.aiKeysRemovedSeen`）就顯示，按「知道了」記下來。
- **白板 AI 面板打開時就讀 vault**（不只在送出時）：面板要先知道這個瀏覽器有沒有 key 才能顯示「這台裝置還沒設 key」；讀到的 header 留在面板的記憶體到面板關掉，送出時直接用，所以訊息在按下的當下就送出（送出後馬上離開白板也不會掉）。閱讀頁翻譯長文前也先看有沒有 key（不然會先跳費用確認）。
- **「登出所有裝置」**在按的這個瀏覽器也先清 key（上面只寫「登出」）；別台照舊不清。
- **CLI** 先 `GET /api/settings/ai` 知道翻譯選哪一家，只送那一把；沒有時 JSON 是 `{ error: "no_api_key", env: "<變數名稱>" }`。帶 key 的請求和 token 一樣只送到 https（或本機）。
- **header 的值**：不是可列印 ASCII 的 key 不送（header 放不了），伺服器就回 `no_api_key`。key 超過 512 字回 400 `invalid_body`。
- **刪舊 key** 之後把 `secure_delete` 設回原本的值；不另外強制 checkpoint（Litestream 管 WAL）。
- **訪客**開 `/settings` 會下載設定頁的 chunk（裡面有一個 1 KB 的 `browser-keys` 小工具），但不下載 vault、畫面是 `VisitorLanding`、沒有任何入口；e2e 檢查訪客不下載 `ai-key-vault`、不送任何 `X-Think-Key-*`、瀏覽器裡沒有 `think-ai-keys`。
- 伺服器沒有 request log，所以「log 不印 key」靠的是 check 路由接住所有錯誤只回 `invalid_key`、錯誤訊息過 `hideKeys`，加上 `docs/deploy.md` 對 Caddy access log 的提醒。
- 計畫的 Task 2、3（use case 與 http）是同一個 commit：簽章和路由要一起改才會編譯。
- 測試用的 `fake-indexeddb` 加進 web 的 devDependencies。
