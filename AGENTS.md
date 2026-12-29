# Think Space：給 AI agent 的入口

這個 repo 是 Think Space：一個閱讀與思考的工作區。白板：一個主題是一個 space，裡面有便利貼、圖片、嵌入的網頁與 YouTube 影片、框和箭頭。閱讀區：像 Obsidian 的資料夾樹，放文章與筆記（markdown），可以和 space 互相提及；還有 RSS 訂閱，新文章進收件匣，選了才存成文章。書庫：上傳 PDF 或 EPUB 在網站裡讀；只能在網頁上傳，CLI 可以列出書與讀內容（`think books`、`think book read`）。畫線：在文章或書裡選一段文字畫線（四種顏色），可以放進 space 變成畫線卡（同一段畫線在每個 space 的卡一起變，出處點了跳回那段），也能在 space 裡手動打一段；CLI 可以照原文新增畫線、放上白板（`think highlight add`、`think highlight place`），改與刪只在網站上；白板上的畫線卡是 `kind: "quote"`。白板卡：把另一個白板放進白板（封面＋名稱，點了打開；網站上用搜尋的「加到這個白板」），CLI 看得到（`kind: "board"`）。文章卡：把閱讀區的一篇文章放進白板（標題、資料夾與摘要，點了打開；一樣用搜尋的「加到這個白板」），CLI 看得到（`kind: "reading"`）。卡片牆（`/cards`）：所有 space 的卡片與沒放進 space 的畫線，依最後修改排，只在網站上看。白板有類型（2026-11-26）：現有的都是「自由白板」（Excalidraw，上面說的這些），另有心智圖（自動排版的節點樹）與系統循環圖（變數之間的 ＋／− 因果連線，程式自己找出增強與調節迴路，自動排版）：在網站上編輯，網站的 AI（問 AI）與 Claude connector 用它們自己的工具改（心智圖 `add_to_mindmap`、`update_mindmap`；系統循環圖 `add_to_loopdiagram`、`update_loopdiagram`，讀得到變數、連線與算出來的迴路；connector 不能刪），CLI 只讀得到節點（`kind: "node"`）、系統循環圖的連線（`kind: "link"`）與 `kind: "chart"`（迴路的名稱），往它們寫會被拒絕（`wrong_board_kind`）。資料存在 VPS 的 SQLite，備份到 Cloudflare R2。一個網站一個擁有者，沒有公開的內容；CLI、connector 用的是那個網址與「帳號」頁新增的 API token。

## 要操作使用者的 space、文件或收件匣（新增、整理、讀取內容）

用 `think` 指令列工具，不要直接呼叫 API 或改資料庫。

- 入門：`think --help`，每個指令都有 `think <指令> --help`（含範例）。
- 完整用法：[docs/cli.md](docs/cli.md)。
- 做法與規則（先讀再寫、怎麼擺放、衝突怎麼處理、刪除前先確認）：
  - [skills/think-space/SKILL.md](skills/think-space/SKILL.md)
  - 放圖：[skills/think-space-svg/SKILL.md](skills/think-space-svg/SKILL.md)
  - 放 skill 畫的圖表、互動圖（HTML 放成互動頁，PNG、SVG 放成圖片）：[skills/think-space-figures/SKILL.md](skills/think-space-figures/SKILL.md)
  - 放 markdown：[skills/think-space-markdown/SKILL.md](skills/think-space-markdown/SKILL.md)
  - 整理 space：[skills/think-space-organize/SKILL.md](skills/think-space-organize/SKILL.md)
  - 翻譯文章：[skills/think-space-translate/SKILL.md](skills/think-space-translate/SKILL.md)
  - 搜尋、查資料（找使用者記過或存過的東西，順著提及往下讀）：[skills/think-space-research/SKILL.md](skills/think-space-research/SKILL.md)

如果 `think whoami` 失敗，請使用者自己執行 `think login`；不要在對話裡要求或複述 token。

## 要改這個 repo 的程式

- npm workspaces：`shared/`（型別、元素建立）、`server/`（Hono + SQLite，備份到 Cloudflare R2；DDD 分層：`domain/` → `application/` → `infrastructure/sqlite/`、`infrastructure/web/`（存網址時抓網頁）、`infrastructure/files/`（書檔），見 CLAUDE.md 的「伺服器分層」；`mcp/` 是 Claude connector 的 MCP 工具，見 docs/connector.md）、`web/`（React + Excalidraw；心智圖在 `web/src/mindmap/`、系統循環圖在 `web/src/loopdiagram/`（自己畫，不用 Excalidraw；共用 `web/src/diagram/`）；書庫在 `web/src/books/`，pdf.js 與 foliate-js 只在那裡 lazy 載入；三種閱讀器（文章、PDF、EPUB）共用的畫線選單、工具列與讀到的位置在 `web/src/reading/`；畫線的共用元件在 `web/src/highlights/`）、`cli/`（`think`）、`trial/`（本機試用版：伺服器的程式在 Service Worker 裡跑，SQLite WASM，見 docs/adr/0044-trial.md）。另有 `extension/`：網頁剪輯 Chrome 擴充功能（純 JavaScript，不在 workspaces 裡，見 docs/extension.md）。
- 測試：`npm test`（各 workspace 的單元測試）、`npm run e2e -w web`（本機 Chrome，不碰 R2 與 AI 供應商）。
- 部署：合併到 `main` 後，GitHub Actions 測試通過就部署（也能在 Actions 頁面手動觸發），見 [docs/deploy.md](docs/deploy.md)。
