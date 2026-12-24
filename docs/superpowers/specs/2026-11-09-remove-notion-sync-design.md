# 拿掉 Notion 同步

2026-11-09，Paul 的要求（「Notion 同步可以拔掉了嗎？」→「拿掉吧」）。R2 備份設計（[2026-11-04](2026-11-04-r2-backup-design.md)）當初就說穩定後要另寫一份設計拿掉 Notion，這份就是。

## 為什麼可以拿掉

- 2026-11-09 唯讀比對過正式站的 SQLite（R2 備份的就是它）和 Notion：白板 9、分組 3、元素 1990、資料夾 15、文章 146、訂閱 39、訂閱分組 6、書 9、畫線 3、素材庫 26 項，id、version、標題、內文長度、附檔全部一致，沒有任何資料只在 Notion。當時 outbox 沒有待同步、沒有失敗；R2 前一天的快照與還原測試都成功。
- R2 已經比 Notion 完整：文章裡的圖片與影片、沒有檔案的書、新聞、白板 AI 對話、AI key 本來就只在 SQLite 與 R2。
- 部落格讀 Think Space 的公開 API，不讀這邊同步到 Notion 的資料庫。

## 做法

拿掉之後，SQLite 是唯一的真實來源，R2（Litestream 持續備份、每日快照、圖片書檔影片）是唯一的備份。

**伺服器**
- 刪掉 `server/src/notion/`（推送、重建、檔案從 Notion 補回、限速）、`infrastructure/sqlite/outbox.ts`、`sync-store.ts`、`http/sync-routes.ts`（`GET /api/sync/status`、`POST /api/sync/resync`，之後是 404）。
- repository 存檔時不再排進 outbox。
- 沒有「從 Notion 重建中，暫時唯讀」：伺服器不再回 503 `rebuilding`，啟動時也不等 Notion。全新的伺服器（沒有資料、R2 也還原不到）就是空的。
- 檔案不見時只從 R2 補（沒設 R2 就是 404）。
- `config` 不讀 `NOTION_TOKEN`、`NOTION_PARENT_PAGE_ID`：VPS 的 `.env` 留著也不會怎樣，可以手動刪掉。
- `entrypoint.sh` 從 R2 還原後不再留 `think.db.restored`（那是給 Notion 找重複頁面用的）。
- `deploy.sh status`（`cli/status.ts`）不再列 `pending`、`failing`、`lastError`、`rebuilding`。

**SQLite**：migration 只能往後加，所以 `outbox`、`notion_pages`、`notion_attached_files`、`meta` 裡 Notion 的資料庫 id 都留著不動，沒有人讀寫（和閃卡的表一樣）。回滾到舊版時，舊版會照樣讀 Notion 設定、推之後的修改；拿掉期間的修改不在 outbox 裡，舊版不會補推，Notion 會缺那段時間的修改。

**畫面**
- 同步 icon 與 `/sync` 頁只看 R2：拿掉「Notion」那一段與「Notion 重建中，暫時唯讀」。
- 「沒有設定備份到 Cloudflare R2」維持黃色，`/sync` 頁的說明改成「資料沒有任何備份」。考慮過改成紅色，但開發與 e2e 沒有 R2，紅色會一直蓋過白板自己的黃色提示（燈號只顯示最嚴重的一行）；正式站有 R2，看不到這一行。
- 白板存檔沒有 `readonly` 狀態了（只有 503 `rebuilding` 會進去）。
- 書檔「超過 5 MB」的原因不再寫 Notion；上限本身（`BOOK_MAX_BYTES`）先不動，要放寬另外做。

**Notion 上的資料**：不刪，留在 Paul 的 Notion 裡當作 2026-11-09 的快照；要不要刪由 Paul 自己決定。

## 不做

- 不刪 SQLite 的表、不清 outbox 的列。
- 不改書檔大小上限。
- 不刪 Notion 上的資料庫。

## 測試

這是拿掉功能，不加新的 e2e。
- 刪掉只測 Notion 的單元測試（推送、重建、對應、限速、Notion 檔案）。
- `boot`、`config`、`http-sync`、`cli-status`、repository 相關的測試改成沒有 Notion 的樣子；加一個測試確認 `/api/sync/status` 不存在、寫入不會再排進 outbox。
- e2e `sync-light`：拿掉 Notion 的情境。
- 跑 `npm test`、typecheck、`deploy/test-deploy*.sh`、e2e 的 `sync-light`、`canvas`、`privacy`。
