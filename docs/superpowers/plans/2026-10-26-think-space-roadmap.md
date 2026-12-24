# Think Space 實作路線圖

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`

整個系統拆成 8 個子計畫（P1–P8）。每個子計畫完成後都是可以獨立測試的成果。P1 和 P2 已經寫好詳細計畫，其餘子計畫會在開始前才寫詳細計畫，因為它們依賴 P1 的驗證結果（卡片在 Excalidraw 上的實作方式）。

## 子計畫一覽

| 編號 | 名稱 | 產出 | 依賴 | 詳細計畫 |
|---|---|---|---|---|
| P1 | 畫布驗證 spike（丟棄式） | 一份量測報告：Excalidraw + 自訂卡片在 500 元素下是否達到效能目標、箭頭/框能否綁定卡片，以及卡片的實作方式建議 | 無 | `2026-10-26-p1-canvas-spike.md` |
| P2 | 後端核心 | VPS 後端：SQLite 工作副本、space/元素 API、擁有者登入、訪客只能讀公開 space、同步佇列（outbox）寫入 | 無 | `2026-10-26-p2-server-core.md` |
| P3 | Notion 同步 | Notion 儲存介面與實作：建立 database、限速推送 outbox、失敗重試、可續跑的完整重建、受保護的「從 Notion 重新同步」、同步狀態 API | P2 | `2026-10-26-p3-notion-sync.md` |
| P4 | 畫布編輯器前端 | 網頁 app：登入、space 列表、Excalidraw 畫布 + 便利貼/文字卡（所見即所得）、自動存檔、同步狀態顯示 | P1、P2 | `2026-10-26-p4-canvas-frontend.md` |
| P5 | 提及與關聯 | `[[` 跨 space 提及選單、提及連結渲染與跳轉、關聯表（提到誰/誰提到它/箭頭連到誰）、元素資訊面板 | P4 | `2026-10-26-p5-mentions-relations.md` |
| P6 | 全域搜尋 | SQLite 全文索引（中文部分字串、簡繁互搜、AND、短查詢備援）、搜尋 API 與搜尋 UI（片段高亮、關聯、跳轉） | P2、P5 | `2026-10-26-p6-global-search.md` |
| P7 | 圖片 | 上傳、壓縮（≤5MB）、縮圖、VPS 快取、Notion 檔案上傳、圖片標題 | P3、P4 | `2026-10-26-p7-images.md` |
| P8 | 訪客體驗與部署 | 訪客唯讀畫布、「私人內容」佔位、手機可觀看、Docker Compose + HTTPS 部署到 VPS（`think.paul-learning.dev`，2026-10-26 上線） | P3–P7 | `2026-10-26-p8-visitors-deploy.md` |
| P9 | AI 用的 think CLI | `think` 指令列工具與 AI skills、API token、寫入時檢查版本、「有新的變更」提示、文字卡表格、SVG 字型（設計：`specs/2026-10-27-think-cli-design.md`） | P8 | `2026-10-27-p9-think-cli.md` |

## 建議順序

1. **P1 與 P2 互不依賴**，可以任選一個先做，也可以同時進行。
2. P1 的結果出來後，若效能未達標，先回報使用者再決定方向，再寫 P4 的詳細計畫。
3. 之後依序 P3 → P4 → P5 → P6 → P7 → P8。P3 與 P4 互不依賴，可同時進行。

## 每個子計畫的完成條件

- 該子計畫的所有測試通過。
- 該子計畫列出的手動驗收步驟都做過並記錄結果。
- 使用者看過成果並同意，才開始下一個子計畫的詳細計畫。
