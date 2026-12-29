# 0018. 備份到 Cloudflare R2

- 狀態：採用（刪除時也刪 R2 上的檔案：[0061](0061-trash.md)、[0089](0089-unused-images.md)）
- 日期：2026-11-04
- 相關：設計文件 [2026-11-04-r2-backup-design.md](../superpowers/specs/2026-11-04-r2-backup-design.md)（[`0d4c09d2`](https://github.com/easylive1989/think-space/commit/0d4c09d2)，2026-11-04）

## 背景

資料只在一台 VPS 上，需要異地備份；拿掉 Notion 之後 R2 是唯一的備份。

## 決定與做法

- 備份到 Cloudflare R2（2026-11-04；2026-11-09 拿掉 Notion 之後是**唯一的備份**。`.env` 有 `R2_*` 時才開，沒設就沒有任何備份；開發、測試、e2e 都**永遠不會碰到 R2**）：
  - 容器裡的 Litestream（`deploy/entrypoint.sh`、`deploy/litestream/`）把 `think.db` 持續備份（最多每分鐘一次、1 天內可還原到任一時間點；2026-11-19 依開發者的要求從 7 天改成 1 天，省 R2 空間）；`think.db` 不存在時先從 R2 還原。
  - 伺服器的 `BackupService`（`application/backup-service.ts`，規則在 `domain/backup.ts`）：每日快照（`db.backup()`，R2 的 lifecycle rule 留 7 天；2026-11-19 以前是 30 天）、圖片與書檔（`file_backups`，schema v25，`files`、`books` 的 trigger 排進去，刪除不刪 R2；例外是 AI 對話的附件，見「AI 生成」）、每天的還原測試（寫 `meta` 的 `backup.probe`、等 75 秒、`litestream restore` 到暫存檔確認有它）。圖片、書檔、影片不見時從 R2 補（`workspace.ts`）。use case 只認得 `application/backup.ts` 的 `ObjectStore`、`LocalFiles`、`DatabaseCopies`；R2 走 S3 API（`infrastructure/backup/r2-object-store.ts`，aws4fetch）。
  - 狀態：設定頁的「同步與備份」（`/settings/backup`，`web/src/pages/BackupSection.tsx`；2026-11-05 到 11-18 是自己一頁 `/sync`，現在 `/sync` 轉到這裡；之後的匯出也放這裡）、`GET /api/settings/backup`（只有擁有者，訪客同一個 401）、`deploy.sh status` 的 `backup`。頁上的「立即備份」打 `POST /api/backup/now`（`BackupService.now`：馬上傳一份快照（當天已經有也傳）、上傳所有等待中的圖片與書（連退避中的），不跑還原測試；一次一個，忙著回 409 `backup_busy`，沒設 R2 回 409 `backup_off`；只有擁有者，訪客同一個 401）。
  - R2 用量（2026-11-11，開發者的要求）：「同步與備份」頁「Cloudflare 備份」最上面的進度條（`pages/backup-usage.ts` 的 `describeUsage`），對 R2 的免費 10 GB（2^30 bytes 的 GB，`domain/backup.ts` 的 `R2_FREE_BYTES`，寫死不能設）畫已用多少，分成持續備份（`db/`）、每日快照（`snapshots/`）、圖片書與影片（`files/`）；80% 以上黃、超過 10 GB 紅並說超出多少，導覽列的同步 icon 不跟著變。伺服器用 S3 的 ListObjectsV2 列整個 bucket 加總（`ObjectStore.list`、`domain/backup.ts` 的 `usageOf`），`daily` 每小時最多一次、「立即備份」後一次，結果存在 `meta` 的 `backup.usage`（JSON）、`usageError`，放在 `BackupView` 的 `usage`、`usageError`、`usageLimit`；量失敗保留上次的數字，不算 `problems`。e2e 在 `sync-light`。
  - 導覽列的同步狀態點（2026-11-05，`web/src/shell/SyncLight.tsx`，規則在 `shell/sync-light.ts` 的 `describeSyncLight`）：2026-11-18 起（開發者的要求）是設定齒輪右下角的彩色小點（以前是另一朵雲），擁有者**唯一**看得到儲存與備份狀態的地方，白板上不再顯示「已存」「儲存中」「未儲存」「已同步」。齒輪連到 `/settings`（經過離開頁面的檢查），滑過去不跳出狀態框，細節在設定頁的「同步與備份」（分類旁邊也有同一個點與「正常／注意／有問題」）。桌機是 ribbon 底部唯一的按鈕，手機在 header；手機的畫布沒有 header，放在白板名稱旁邊。綠：開著的白板已存到伺服器、R2 備份正常；灰：儲存中或還沒讀到；黃：沒設定 R2、有元素存不進去、讀不到伺服器；紅：存不到伺服器（含登入過期）、R2 的 `problems`。開著的畫布用 `shell/sync-state.ts` 的 `reportSave` 回報存檔狀態；齒輪或設定頁在畫面上時每 30 秒、切回分頁、存檔後 2 秒讀 `/api/settings/backup`。訪客沒有齒輪、不打這個 API，開 `/sync`、`/settings` 只看到 `VisitorLanding`。e2e：`npm run e2e -w web -- sync-light`（假的 API 回應模擬各種狀態與立即備份）。
  - 設計見 [docs/superpowers/specs/2026-11-04-r2-backup-design.md](../superpowers/specs/2026-11-04-r2-backup-design.md)。
