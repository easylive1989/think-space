# 備份到 Cloudflare R2：設計

日期：2026-11-04
狀態：已實作（2026-11-04）

## 目標

- SQLite 與檔案（圖片、書、封面）有一份在 VPS 以外、隨時能還原的備份，不花錢。
- 備份會自己驗證，壞了或停了要讓人知道。
- 穩定一兩個月後，可以拿掉 Notion 同步（另寫一份設計，不在這次範圍）。

不做：換資料庫、多使用者、拿掉 Notion。

## 為什麼是 R2 + Litestream

- R2 免費方案每月 10GB 空間、100 萬次寫入（Class A）、1000 萬次讀取（Class B），下載不收費（[價格頁](https://developers.cloudflare.com/r2/pricing/)，2026-10-30 版）。100 本 5MB 的書約 0.5GB。
- Litestream 照 SQLite 的 WAL 持續上傳，可以還原到任一時間點；官方文件有 R2 的設定（[S3-compatible guide](https://litestream.io/guides/s3-compatible/)）。資料庫已經是 `journal_mode = WAL`（`server/src/db/open.ts`）。
- 網站本來就在 Cloudflare（Tunnel、DNS），不多一家廠商。

## 三層備份

| 層 | 內容 | 頻率 | 還原到 |
| --- | --- | --- | --- |
| 1. Litestream | `think.db` 的 WAL | 有變動時每 1 分鐘上傳一次 | 7 天內任一時間點（最多掉 1 分鐘） |
| 2. 每日快照 | `think.db` 完整一份 | 每天一次，R2 留 30 天 | 每天的狀態 |
| 3. 檔案 | `FILES_DIR` 的圖片、書、封面 | 寫入後馬上上傳 | 最新 |

第 2 層刻意不用 Litestream：Litestream 0.5 是比較新的改版，萬一它出問題，還有一份跟它無關的完整檔案。

## 1. Litestream（容器裡）

- **跑在 app 容器裡**，用 `litestream replicate -exec "node --import tsx src/main.ts"` 當 app 的父程序。不另開 sidecar 容器，原因是第 4 節的還原測試要在 app 裡呼叫 `litestream restore`，而且兩個容器共用一個 SQLite 檔要處理檔案鎖與 uid。
- Dockerfile 從官方 image `litestream/litestream:0.5.17` 複製執行檔，**固定版本與 digest**（multi-arch，arm64 與 amd64 都有）。0.5.18 是 2026-11-03 才出的，先不用。
- 設定檔 `deploy/litestream/r2.yml`：replica `type: s3`、`endpoint: https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`、`region: auto`、`bucket: ${R2_BUCKET}`、`path: db`、`sync-interval: 1m`；`snapshot.retention: 168h`（Litestream 預設只留 24 小時，改成 7 天）。`deploy/litestream/file.yml` 只給 `test-image.sh` 用（`LITESTREAM_FILE_REPLICA`，備份到本機資料夾）。
- Litestream 會在資料庫裡建 `_litestream_seq`、`_litestream_lock` 兩張表，並且會短暫拿寫入鎖；better-sqlite3 預設等鎖 5 秒（`timeout`），所以伺服器的寫入不會因此失敗。
- **啟動順序**（新的 `deploy/entrypoint.sh`）：
  1. 沒設 `R2_BUCKET`：直接跑 node，和現在一樣（本機開發、e2e、測試都走這條）。設了 `R2_BUCKET` 卻少了其他三個：拒絕啟動。
  2. `/data/think.db` 不存在：`litestream restore -if-replica-exists -o /data/think.db`。R2 上有就還原；沒有就是全新的，伺服器照現在的流程從 Notion 重建。
  3. `exec litestream replicate -exec …`。
- **停止：** Litestream 收到 SIGTERM 會轉給 node，等 node 結束（現在 node 最多等 30 秒做完手上的 Notion 同步），再做最後一次上傳（`shutdown-sync-timeout` 預設 30 秒）。`stop_grace_period` 從 30 秒加到 60 秒。
- **還原後的 Notion：** 從 R2 還原最多掉最後 1 分鐘，那段時間已經推到 Notion 的修改 SQLite 這邊沒有。同步只把 SQLite 的內容推到 Notion、不比版本，所以之後再改到同一個東西時，會用還原後的內容蓋掉 Notion 上的（那一分鐘的修改要從 Notion 的頁面歷史找回）。為了不建出重複的頁面：entrypoint 從備份還原後留下 `think.db.restored`，伺服器啟動時把 outbox 全部標成 `create_started`，推送前先在 Notion 找頁面（`sync-store.ts` 的 `afterRestoreFromBackup`）。推送前比對 Notion 的版本是之後可以補的（記在 backlog）。
- **R2 的寫入次數：** 上傳一分鐘最多一次（每月最多約 4.3 萬次），加上壓縮（compaction）的上傳。另外 Litestream 找舊 L0 檔時會列出 bucket（ListObjects 也算 Class A），預設每 15 秒一次、每月約 35 萬次，所以 `l0-retention-check-interval` 改成 10 分鐘。實測的數字見「費用估計」。

## 2. 每日快照（app 裡）

- `BackupService`（`application/backup-service.ts`）每 24 小時一次（和 `feedRefreshMs` 一樣在 `boot.ts` 排程；重建中不做）：
  1. better-sqlite3 的 `db.backup()` 寫到 `FILES_DIR/tmp/snapshot-<日期>.db`（線上備份，不擋寫入）。
  2. 上傳到 R2 的 `snapshots/think-<YYYY-MM-DD>.db`，刪掉暫存檔。
- 30 天後自動刪：在 R2 bucket 設 lifecycle rule（`snapshots/` 前綴 30 天過期），程式不用管。

## 3. 檔案（app 裡）

- 新的表 `file_backups`（schema v25）：`path`（相對 `FILES_DIR`）、`queued_at`、`uploaded_at`、`attempts`、`last_error`。和 Notion 的 outbox 一樣，**先記在 SQLite 再上傳**，伺服器重開也不會漏。
- 寫入檔案的地方（`files/file-store.ts` 的 `save`、書檔的寫入）在同一個流程裡排一筆。背景每 30 秒上傳排著的，失敗依次數拉長間隔重試。
- 第一次啟用時，把 `FILES_DIR` 裡現有的檔案（不含 `tmp/`）全部排進去。
- 刪除：**不刪 R2 上的檔案**。備份的用途是救回東西，誤刪後也要找得回來。空間真的變多時再加清理。
- **還原：** 現在 `notion/file-recovery.ts` 在檔案不見時從 Notion 抓。加一個 R2 的來源排在 Notion 前面：先從 R2 抓，沒有才找 Notion。整個 volume 不見時，打開哪張圖就補哪張，不用一次全部下載。

## 4. 驗證與警告

- **每日還原測試**（`BackupService.daily`，排在快照後面）：
  1. 在 `meta` 寫 `backup.probe`（現在的時間），這是一筆會被 Litestream 上傳的修改。
  2. 等 75 秒（Litestream 最多每分鐘上傳一次）。
  3. `litestream restore -integrity-check full -o FILES_DIR/tmp/verify-….db`，再用 better-sqlite3 唯讀打開、`quick_check`，讀出 `backup.probe`。
  4. 記號一樣才算成功（證明備份還原得回來，而且跟得上最新的修改）；結果寫到 `meta` 的 `backup.verifiedAt`、`backup.verifyError`，刪掉暫存檔。
  - 原本想比對各表的筆數，改用記號：筆數在等待的期間本來就會變，記號才分得出「備份落後」。
- 快照與還原測試都是成功後 24 小時再做；失敗的話一小時後再試。伺服器關機時不等還原測試（`AbortSignal`）。
- **哪裡看得到：**
  - `deploy.sh status`（`cli/status.ts`）加 `backup: { lastSnapshot, verifiedAt, filesPending, lastError }`。
  - 設定頁加一個「備份」區塊，只有擁有者看得到：最後一次快照、最後一次驗證、待上傳的檔案數。超過 2 天沒有成功的快照或驗證，就顯示紅色警告。
  - API：`GET /api/settings/backup`，只有擁有者，訪客同一個 401（照隱私規則）。
- 不寄信、不推播（要另外的服務），先靠設定頁與 status。

## 5. 程式結構

- use case 只認得 `application/object-store.ts` 的 `ObjectStore` 介面（`put(key, file)`、`get(key)`、`list(prefix)`）。
- 實作 `infrastructure/r2/r2-object-store.ts`，用 `@aws-sdk/client-s3`（R2 相容 S3 API）。
- 測試用記憶體或本機資料夾的假 `ObjectStore`；和 Notion、Groq、Claude 一樣，**測試與 e2e 永遠不會打到 R2**（e2e 不設 R2 的環境變數）。
- `deploy/test-image.sh` 加一段：用 Litestream 的 `file` replica（指到暫存資料夾）跑一次寫入 → 停容器 → 刪 volume → 啟動，確認資料從備份還原回來。

## 6. 秘密與安全

- 新的環境變數放在 VPS 的 `.env`：`R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET`。更新 `deploy/env.example`。不印、不 commit、不寫進 log。
- R2 的 API token **只給這一個 bucket 的讀寫權限**。bucket 不開公開存取、不綁網域。
- `think.db` 裡有明文的 Claude 與 Groq API key、session epoch，所以**備份本身就是秘密**。R2 在伺服器端加密，但 Cloudflare 與拿到 token 的人看得到內容。
- **不另外加密**（2026-11-04 Paul 同意）：內容本來就以明文存在 Notion，加密只多保護 API key；代價是多一把金鑰要保管（丟了備份就打不開），檔案也要自己加密。改用其他方式降低風險：token 只給這個 bucket、和其他服務的 token 分開；懷疑外洩就撤銷 token、換 Claude 與 Groq 的 key。

## 7. 還原手冊（寫進 docs/deploy.md）

- **整台 VPS 壞了／volume 不見：** 重新部署。entrypoint 從 R2 還原資料庫，檔案打開時從 R2 補。
- **還原到某個時間點（例如誤刪）：** 停容器 → `litestream restore -timestamp <時間> -o think.db` → 換上 → 啟動。
- **Litestream 的備份也壞了：** 從 `snapshots/` 下載前一天的快照換上。
- 最後一招照舊：從 Notion 重建。

## 費用估計

- 空間：資料庫幾十 MB × 30 天快照 + Litestream 的 WAL + 檔案。以 100 本書計約 1 到 2GB，低於 10GB。
- 寫入（Class A，含 ListObjects）：2026-11-04 用假的 S3 實測 Litestream 0.5.17 與 `deploy/litestream/r2.yml`：
  - 每 10 秒寫一次、持續 5 分鐘：約 76 次（每分鐘約 15 次，含壓縮的上傳與刪除）。
  - 停止寫入後幾分鐘內把壓縮做完，之後完全沒有修改時只剩每 10 分鐘 2 次 ListObjects（每月約 8,600 次）。
  - 每天實際在寫的時間算 2 小時：約 1,800 次／天，加上閒置的部分，每月約 6.5 萬次。就算一整個月每 10 秒都在寫，也約 65 萬次，仍在 100 萬以內（但 R2 額度是整個帳號一起算）。
  - 快照每月 30 次，檔案每個新檔一次。
- 讀取：每日驗證要下載一次備份，約 30 次還原，遠低於 1000 萬次。
- 超過免費額度時每 GB 每月 0.015 美元。

## 待決定

1. ~~Cloudflare 啟用 R2 要不要綁卡~~：Paul 的帳號已經在用 R2，不用再確認。免費額度是整個帳號一起算，其他服務用掉的也要算進去。
2. ~~備份要不要加密~~：不加密，見第 6 節（Paul 同意）。
3. ~~快照留幾天~~：30 天（Paul 確認）。

## 拆成的 task

- **Task 1（完成）：** Dockerfile 加 Litestream、`entrypoint.sh`、`deploy/litestream/*.yml`、compose 改 grace period；`test-image.sh` 用 file replica 測還原。沒設 R2 時行為和現在一樣。
- **Task 2（完成）：** `ObjectStore` 介面、R2 實作、假的實作；每日快照。
- **Task 3（完成）：** `file_backups`（schema v25）、檔案上傳佇列、補上現有檔案、`file-recovery` 先找 R2。
- **Task 4（完成）：** 每日還原測試、`status` 與設定頁的「備份」區塊、`GET /api/settings/backup`（含隱私 e2e）。
- **Task 5（文件完成）：** `docs/deploy.md` 還原手冊、`env.example`。在 Cloudflare 建 bucket、token、lifecycle rule，填 VPS 的 `.env`，由 Paul 做。
- **之後（另一份設計）：** 穩定一兩個月後，拿掉 Notion 同步。

## R2 用量（2026-11-11）

Paul 要在「同步與備份」頁看到備份占了 Cloudflare 多少空間。

- **怎麼量：** 伺服器用現有的 R2 key 打 S3 的 ListObjectsV2（一次 1000 個物件，一次算一個 Class A），把 `Size` 加總，依前綴分成 `db/`（Litestream）、`snapshots/`、`files/`（其他的併進 `files`）。不用 Cloudflare 的 GraphQL analytics，因為那要另一把 API token。`daily`（每 10 分鐘）裡每小時最多量一次，「立即備份」後再量一次；一個月幾千次列表，離免費的 100 萬次很遠。
- **存在哪：** `meta` 的 `backup.usage`（`BackupUsage` 的 JSON：`at`、`total`、`db`、`snapshots`、`files`、`other`）、`backup.usageTriedAt`、`backup.usageError`。量失敗只寫 `usageError`，保留上次的數字；成功清掉。不算 `problems`，同步 icon 不變色。
- **API：** 放進 `BackupView`（`usage`、`usageError`、`usageLimit`），沒有新的 API；訪客照舊同一個 401。
- **上限：** R2 的免費額度 10 GB（GB 是 2^30 bytes），寫死，不能設定。
- **畫面：** 「Cloudflare 備份」最上面一條進度條，三色分項、「N 分鐘前量的」；≥ 80% 黃色並提醒超過的部分每 GB 每月約 US$0.015，超過 10 GB 紅色並說超出多少；還沒量過寫「還在計算用量…」；量失敗紅字寫原因、旁邊寫「上次量：…」。
