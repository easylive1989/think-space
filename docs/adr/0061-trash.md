# 0061. 垃圾桶

- 狀態：採用（「資料夾一起刪除」那段部分取代了「資料夾的刪除不進垃圾桶」與「資料夾也刪了就『未分類』」）
- 日期：2026-12-03
- 相關：沒用到的圖片與影片也放進垃圾桶，見 [ADR 0089](0089-unused-images.md)；設計文件 [2026-12-03-trash-design.md](../superpowers/specs/2026-12-03-trash-design.md)（[#291](https://github.com/easylive1989/think-space/pull/291)，2026-12-03）

## 背景

刪掉的文章與白板要能找回來，30 天後才真的刪。

## 決定與做法

**垃圾桶（2026-12-03，開發者的要求：「顯示剛剛刪掉的文章或白板」「超過三十天就刪除」「估算容量、顯示在備份」「永久刪除時只被它用到的圖片、影片、互動頁一起刪」）：**
- 刪掉的文章（文件裡的，含 HTML 文章；收件匣的照舊到期就真的刪）與五種白板先進垃圾桶，`TRASH_DAYS` 30 天（`shared/src/trash.ts`）後永久刪除。資料夾、書、畫線、卡片的刪除不進垃圾桶。資料（schema v54）：`articles.deleted_at`、`spaces.deleted_at`、`elements.with_space`（刪白板時跟著它刪的元素，`removeAllInSpace` 標上；寫入元素時歸零）。每次開資料庫 `db/schema.ts` 的 `settleTrash` 補上舊版（或回滾後）刪的：`deleted_at` 是那時候（所以上線前刪的從上線那天算 30 天），已刪除白板上 `updated_at` 和白板一樣的已刪除元素標 `with_space`。
- 還原（`infrastructure/sqlite/trash-repository.ts`）：文章回到原本的資料夾（資料夾也刪了就「未分類」；`source_url` 已經被別篇用了就拿掉），重寫搜尋索引與提及、畫線的標籤；白板回到原本的分組（刪了就不分組）、`revision` +1，`with_space` 的元素回來（版本 +1、重寫索引，畫線已經刪掉的畫線卡不回來），之前就刪掉的不動。
- 永久刪除（`purge`）：真的刪掉那一列與它的元素、提及、搜尋索引、播到哪、AI 對話串（附件由 trigger 處理）；**只被它們用到的檔案**一起刪：從它們的內容（文章的標題與內文、白板的封面與元素的 `text`、`data`、它們的 AI 對話與提議）用 `domain/trash.ts` 的 `fileIdsIn` 找出像 id 的字，在其他文章（含收件匣、垃圾桶裡這次不刪的）、其他白板的元素（含已刪除的）、封面、書、素材庫、其他 AI 對話與提議裡用 `instr` 找不到的才刪：刪 `files`／`videos`／`html_pages` 與 `file_backups` 的列、記進 `file_drops`（影片的 id 寫成 `<uuid>.<格式>`），`infrastructure/files/dropped-files.ts` 的 `sweep` 在背景刪磁碟上的檔案，有 R2 時 `BackupService.removeDropped` 再刪 R2 上的。容量（`bytes`）用同一個判斷：字的 bytes 加上只被垃圾桶裡的東西用到的檔案，是估算（要掃整個帳號，所以 `TrashService` 對同一份垃圾桶記 10 分鐘）。卡片頁從每個白板刪掉的共用卡片（`removeCard`），垃圾桶裡白板上的那一份不會跟著還原（`keepCardGone`）。`BackupService.removeDropped` 只刪磁碟上已經刪掉（`on_disk = 0`）的檔案的 R2 副本。
- `TrashService`（`application/trash-service.ts`）：`list`、`size`、`notice`、`restore` 先刪掉超過 30 天的（所以過期的不會列出、還原），`expire` 由伺服器每小時對每個帳號跑一次（`boot.ts`）。API（`http/trash-routes.ts`，只有擁有者，訪客同一個 401，只讀 token 只能 GET）：`GET /api/trash`（`TrashView`：`items` 新的在前，`kind`、`title`、`boardKind?`、`place?`（資料夾路徑或分組）、`placeGone?`、`deletedAt`、`expiresAt`；`bytes`；`days`）、`GET /api/trash/size`（`{ count, bytes }`）、`POST /api/trash/<id>/restore`（`{ item }`，不在垃圾桶 404 `not_in_trash`）、`DELETE /api/trash/<id>`、`DELETE /api/trash`（`{ purged }`）。擁有者打開垃圾桶裡的 `GET /api/articles/<id>`、`/api/spaces/<id>`、`/api/spaces/<id>/elements` 是 404 帶 `trash: { kind, deletedAt, expiresAt }`。試用版沒有垃圾桶（刪除照舊）。
- 畫面：設定頁的「垃圾桶」（`/settings/trash`，`pages/TrashSection.tsx`）：容量、「全部／文章／白板」、「清空垃圾桶」，每一列是種類、名稱、灰字（種類 · 原本的位置或「還原後放到『未分類』」 · 刪除時間）、「還剩 N 天」（3 天以內黃色，最後一天「明天永久刪除」；手機併進灰字）、「還原」（通知有「打開」）、⋯「永久刪除…」；永久刪除與清空先跳原生 `<dialog>` 確認（取消有 focus）。打開垃圾桶裡的文章或白板是 `ui/TrashedNotice.tsx`（「這篇文章在垃圾桶裡，還剩 N 天就會永久刪除」與「還原」）。「同步與備份」有一行「垃圾桶約 N MB，30 天內會永久刪除」連到垃圾桶。刪除文章、白板的確認寫會移到垃圾桶。隱私權政策的「刪除你的資料」有寫。
- e2e：`npm run e2e -w web -- trash`（含訪客 401、只讀 token 403）。設計見 [docs/superpowers/specs/2026-12-03-trash-design.md](../superpowers/specs/2026-12-03-trash-design.md)。

**資料夾連同裡面的文章一起刪（2026-12-22，開發者的要求：「使用者要可以直接刪掉文件中的資料夾，底下的文章也一併刪除」；還原時資料夾一起回來是開發者在決定卡片上選的）：**
- `DELETE /api/folders/<id>?withContents=1`（`ReadingService.deleteFolder(id, true)`）在同一個 transaction 裡把資料夾、它底下所有的子資料夾（軟刪除，`deleted = 1`）與裡面所有的文章（進垃圾桶）一起刪掉。不帶參數照舊：有東西就 409 `folder_not_empty`，所以 CLI 的 `think folder delete` 不變。只有擁有者，訪客同一個 401（e2e `privacy`），只讀 token 403（e2e `trash`）。
- 還原文章時，它的資料夾已經刪了就**連同上層一起救回來**（`trash-repository.ts` 的 `bringFoldersOf`，資料夾的列一直都在，只把 `deleted` 改回 0），文章回到原本的資料夾；資料夾的列不存在才放到「未分類」。所以垃圾桶的灰字寫原本的資料夾路徑（含已刪除的資料夾），不再寫「還原後放到『未分類』」。資料夾本身仍不進垃圾桶、不會單獨列出。
- 畫面：文件目錄裡資料夾的「⋯ › 刪除」跳原生 `<dialog>` 確認（`ui/ConfirmDialog.tsx`，從 `TrashSection` 抽出來共用；取消有 focus，Esc 或點外面取消）：寫出會一起移到垃圾桶的篇數（含子資料夾裡的，`folder-tree.ts` 的 `folderContents`），按鈕「刪除資料夾與 N 篇文章」；空的資料夾只問「刪除資料夾「名稱」？」。正在看的文章跟著刪掉時回到 `/read`。
- e2e：`npm run e2e -w web -- trash` 的情境 3。
