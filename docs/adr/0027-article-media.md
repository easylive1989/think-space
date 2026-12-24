# 0027. 文章裡的圖片與影片

- 狀態：採用
- 日期：2026-11-08
- 相關：設計文件 [2026-11-08-blog-design.md](../superpowers/specs/2026-11-08-blog-design.md)（[#127](https://github.com/easylive1989/think-space/pull/127)，2026-11-08）

## 背景

部落格搬家需要文章能放圖片、GIF 與影片。

## 決定與做法

- 文章裡的圖片（2026-11-08，部落格搬家的 Task 1，見 [docs/superpowers/specs/2026-11-08-blog-design.md](../superpowers/specs/2026-11-08-blog-design.md)）：編輯器有圖片節點（`@tiptap/extension-image`，`inline: true`；之前沒有，編輯有圖片的文章會把圖片變成說明文字），貼上、拖進來、工具列的「圖片」都上傳到 `POST /api/files`，寫成 `![說明](/api/files/<id>/display)`（`reader/article-images.ts`）。多於一格的圖片（GIF 動圖）存成 animated WebP（`files/process.ts`，縮圖是第一格）。訪客拿不到（和不存在的檔案一樣 404）。e2e：`npm run e2e -w web -- article-images`。

- 文章裡的影片（2026-11-08，部落格搬家的 Task 2）：同一個按鈕（「圖片／影片」）、貼上、拖進來都能放 MP4、QuickTime（.mov）、WebM，`POST /api/videos`（只有擁有者，最多 100 MB，`domain/video.ts` 只看開頭位元組判斷格式、不轉檔；同一個檔案只存一次），檔案在 `FILES_DIR/videos/<id>.<mp4|webm>`、`videos` 表（schema v29）。markdown 照圖片寫 `![說明](/api/videos/<id>)`，畫面與編輯器都畫成 `<video controls>`（`cards/markdown.ts` 的 `isVideoSrc`）。`GET /api/videos/<id>` 支援 `Range`、QuickTime 當 `video/mp4` 送（Chrome 不播 `video/quicktime`）；訪客一律拿不到，和不存在一樣 404。備份到 R2（`file_backups` 的 `video`，`files/videos/…`），檔案不見時從 R2 補。e2e：`npm run e2e -w web -- article-video`（Chromium 不播 H.264，影片是瀏覽器自己錄的 WebM）。
