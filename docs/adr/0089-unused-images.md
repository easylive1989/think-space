# 0089. 沒用到的圖片與影片

- 狀態：採用
- 日期：2026-12-19
- 相關：設計文件 [2026-12-19-unused-images-design.md](../superpowers/specs/2026-12-19-unused-images-design.md)（[#391](https://github.com/easylive1989/think-space/pull/391)）；補充 [ADR 0061 垃圾桶](0061-trash.md)、[ADR 0064 文章的版本歷史](0064-article-history.md)

## 背景

開發者問：「換過截圖之後，原本的圖還會存在 db 或 Cloudflare R2 嗎？」以前會，而且永遠不會刪：圖片、影片只有在用到它的文章或白板從垃圾桶永久刪除時才刪，在文章裡換掉、刪掉一張圖什麼都不清，R2 上的副本也一直留著；也沒有地方能刪單一張圖。

## 決定與做法

**沒用到的圖片與影片先進垃圾桶，30 天後刪（2026-12-19，開發者的要求；「舊版本算在用」是開發者選的）：**
- 「在用」：圖片或影片的 id 出現在任何內容裡：文章（文件、收件匣、垃圾桶裡的）的標題、內文、摘要、AI 簡介，**文章的舊版本**（`article_versions`、`article_version_parts`）與翻譯，白板的元素（沒刪的，或跟著垃圾桶裡的白板刪的 `with_space`），白板、書、書架的封面，素材庫，AI 對話、提議與復原記錄，Notion 搬來的圖，閃卡，畫線。清單是 `infrastructure/sqlite/unused-file-repository.ts` 的 `FILE_NAMING_COLUMNS`；資料庫的每張表都要列在它或 `NEVER_NAMES_FILES`，新表沒歸類 `server/test/unused-files.test.ts` 就失敗。
- 每天的檢查（`application/unused-files-service.ts` 的 `check`，`boot.ts` 每小時叫，`meta` 的 `unused_files.checked_at` 讓它一天最多真的跑一次）：一次讀完上面所有的字，用 `domain/trash.ts` 的 `fileIdsIn` 收集出現過的 id；上傳超過 1 天（`UNUSED_GRACE_MS`，剛上傳的可能還在編輯器的草稿裡）而且沒出現的，記進 `file_unused`（schema v62：`kind`、`id`、`since`）；記過的又被用到就刪掉那一列。`since` 超過 30 天（`TRASH_DAYS`）的，刪之前在同一個 transaction 裡再整個檢查一次，還是沒用到才刪 `files`／`videos` 的列與 `file_backups`、記進 `file_drops`，之後和垃圾桶一樣由 `dropped-files.ts` 刪磁碟、`BackupService.removeDropped` 刪 R2。
- 垃圾桶（`GET /api/trash`）多 `kind: "image" | "video"` 的項目（`title` 空的、`deletedAt` 是 `since`、`bytes`、圖片的 `width`、`height`、影片的 `format`），算進容量；`DELETE /api/trash/<id>` 與清空也刪它們（再檢查一次，用回去的不刪、回 404），沒有還原。畫面：設定 › 垃圾桶多「圖片」分類，一列是縮圖、「圖片 · 寬×高」、灰字「沒有地方用到 · N 前發現 · 大小」、還剩幾天、⋯「永久刪除…」。
- 從版本歷史刪一張圖（因為舊版本算在用，只在舊版本裡的圖不會自己進垃圾桶）：`reader/OldMediaTools.tsx` 在舊版本的圖片、影片上（滑過去，手機點一下）放 ⋯「永久刪除這張圖片…」，先跳原生 `<dialog>`（取消有 focus）；`GET /api/media/<id>`（`{ kind, inUse }`）說除了舊版本以外還有沒有地方在用，在用的對話框只說「還有地方在用這張圖片，先從那裡拿掉才能永久刪除。」；`DELETE /api/media/<id>` 在用回 409 `file_in_use`。兩個 API 只有擁有者，訪客同一個 401，只讀 token 只能 GET（e2e `privacy`）。
- 刪掉的圖：`reader/gone-media.ts` 的 `useGoneMedia` 讓文章與版本歷史裡載不到、而且伺服器回 404 的站內圖片、影片顯示灰框「圖片已刪除」／「影片已刪除」（離線之類的失敗照舊）。圖片在瀏覽器快取一年，所以刪掉之後 `forgetMedia` 用 `cache: "reload"` 重新要一次，讓 404 取代快取。
- 垃圾桶的永久刪除（ADR 0061）順便補上：被刪的文章的舊版本與翻譯裡的圖也算「只被它用到」，別的文章的舊版本與翻譯還在用的圖不刪。
- 試用版沒有垃圾桶，也沒有這個。
- e2e：`npm run e2e -w web -- unused-images`。
