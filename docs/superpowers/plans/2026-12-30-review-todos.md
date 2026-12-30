# 回顧產生的待辦：實作計畫

設計：[2026-12-30-review-todos-design.md](../specs/2026-12-30-review-todos-design.md)

## Task 1：待辦清單

1. `domain/todo.ts` 與 `test/domain/todo.test.ts`：新增、結束、復原、結果的規則。
2. schema v69、`todo-repository.ts`、`todo-service.ts`、`todo-routes.ts`，`test/http-todos.test.ts` 先寫。
3. 匯出（`data.json`、`待辦.md`）與試用版。
4. `web/src/reader/TodosView.tsx`、側欄的一列、`/inbox/todos`，`web/test/todos.test.tsx` 先寫。
5. e2e `todos`、`privacy`、`export`；ADR 0136、隱私權政策、README。

## Task 2：回顧結尾勾選

1. `domain/review-chat.ts` 的 `offerTodos`、`answerOffer`，單元測試先寫。
2. schema v70、兩個 repository 的新欄位、`propose_todos` 工具、`POST /api/review/:day/todos`，`test/http-review-chat.test.ts` 先寫。
3. `web/src/ask/ReviewTodos.tsx`、清單卡片上的回顧與來源，單元測試先寫。
4. e2e `review-todos`、`privacy`；ADR 0137、隱私權政策。

## Task 3：回顧開場先問舊的

1. `domain/todo.ts` 的 `askingNow`、repository 的 `toAsk`／`markAsked`（schema v71），`answerAsk`；`test/http-review-chat.test.ts` 先寫。
2. `web/src/ask/ReviewAsks.tsx`、邀請多一行，單元測試先寫。
3. e2e `review-asks`、`privacy`；ADR 0138、隱私權政策。

## Task 4：和 AI 一起做

1. schema v72、`todo-service` 的 `workOn`／`ofThread`／`attachNote`、問 AI 的 `todo`；`test/http-todo-work.test.ts` 先寫。
2. `web/src/ask/TodoBar.tsx`、`openTodo`、清單的按鈕與筆記，單元測試先寫。
3. e2e `todo-work`、`privacy`；ADR 0139、隱私權政策。

## 之後

CLI 與 connector 要不要能讀寫待辦，還沒決定。
