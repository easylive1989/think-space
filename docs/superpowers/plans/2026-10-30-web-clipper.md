# 網頁剪輯 Chrome 擴充功能 實作計畫

設計：[2026-10-30-web-clipper-design.md](../specs/2026-10-30-web-clipper-design.md)
分支：`claude/project-thread-d2duxg`。每個 Task 一個 commit，由使用者決定順序；合併到 `main` 前先問。

## Task 1：伺服器擷取「送來的 HTML」

- `infrastructure/web/clip.ts`：`clipPage`、`clipSelection`，用 Defuddle（和 Obsidian Web Clipper 同一套）；`parse-thread.mjs`、`parse-worker.ts` 加 `clipPage`、`clipSelection` task。
- 先寫失敗的測試：正文轉 markdown、相對網址轉絕對、`[[`、`{{` 跳脫、選取整段保留、空內容 `no_content`。

## Task 2：`POST /api/articles/clip`

- `application/page-clipper.ts`（介面）、`ReadingService.clipArticle`，和 `importArticle` 共用查重與建文章。
- `http/validation.ts`：`clipArticleBody`、`clipBodyLimit`（5 MB）；`reading-routes.ts` 加 route。
- 先寫失敗的測試：use case（新、已存過、太大、no_content）、route（訪客 401、壞 body 400、超過 5 MB 413）。
- `web/e2e` 的 privacy 情境加上 clip 的訪客 401。

## Task 3：擴充功能本體

- `extension/`：manifest、popup（自動存整頁／有選取時二選一、結果與連結、未登入提示）、options（網站網址＋要權限）、`clip.js`、圖示（沿用網站的 icon）。
- `clip.js` 的單元測試。
- e2e `clipper` 情境：載入擴充功能、登入、剪輯 JS 畫出的頁面、檢查文章在未分類；未登入的提示。這一步也驗證 cookie 有帶上。

## Task 4：文件

- `docs/extension.md`、`CLAUDE.md`、`AGENTS.md`、`docs/backlog.md`（如果有剩下的小問題）。

## Task 5：拿掉網頁上的「存網頁文章」（＋網址）

- 等介面改版的分支合併到 `main` 後再做，避免衝突。
- 拿掉 `ReaderPage` 的按鈕與 `ImportDialog`；`POST /api/articles/import` 保留（CLI 與收件匣在用）。
- 改 reader 的 e2e 與截圖。
