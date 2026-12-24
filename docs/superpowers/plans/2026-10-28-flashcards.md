# 閃卡：實作計畫

> **已移除（2026-10-29）：** 閃卡功能已經整個拿掉，這份文件只留作紀錄。

設計見 [../specs/2026-10-28-flashcards-design.md](../specs/2026-10-28-flashcards-design.md)。每個 task 先寫會失敗的測試，看它失敗，再實作。

1. **shared：排程**（`shared/src/flashcards.ts`，測試 `shared/test/flashcards.test.ts`）
   - `newSchedule`、`nextSchedule`（四種評分）、`previewDue`、`formatInterval`、`studyDayStart`（台北凌晨 4 點）。
   - 加 `ts-fsrs@5.4.2`（固定版本）。
2. **server：資料與 store**（schema v12、`store/flashcard-store.ts`，測試 `server/test/store-flashcards.test.ts`）
   - 新增、列出、編輯（base 檢查）、刪除、評分、復原、佇列（新卡上限、學習中 20 分鐘、複習中到今天結束、順序）、summary。
   - 刪除 space 連帶刪除閃卡。
3. **server：API**（`http/flashcard-routes.ts`，測試 `server/test/http-flashcards.test.ts`）
   - 全部 requireOwner；驗證 body；409 衝突；重建中唯讀。
4. **server：Notion**（mapping、schema、sync worker、rebuild，測試加在既有的 notion 測試檔）
   - 推送、刪除進垃圾桶、重建後排程相同、長文字、略過壞列與已刪除 space 的閃卡。
5. **web：API client 與複習頁**（`web/src/flashcards/`，測試 `web/test/review-page.test.tsx`）
   - 翻面、評分、按鈕時間、鍵盤、復原、完成畫面、衝突提示。
6. **web：閃卡列表與對話框**（測試 `web/test/deck-page.test.tsx`、`web/test/flashcard-dialog.test.tsx`）
7. **web：入口**：首頁「複習 (N)」、畫布「閃卡」與「做成閃卡」。
8. **e2e**：`flashcards` 情境（做成閃卡 → 複習 → 復原），privacy 加閃卡 API 檢查；跑 perf。
9. **文件**：CLAUDE.md 架構重點、backlog（CLI 留給下一個 PR）。
