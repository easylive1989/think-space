# 0148. connector 可以列出與新增待辦

- 狀態：採用
- 日期：2027-01-02
- 相關：[0136](0136-todos.md)、[0033](0033-claude-connector.md)、[docs/connector.md](../connector.md)、`server/src/mcp/tools.ts`、`server/src/mcp/write-tools.ts`

## 背景

待辦只能在網站上或用 `POST /api/todos`（可讀可寫的 API token）新增，Claude 等連接的 AI 沒有工具。Paul 想在和 AI 談話時直接把想做的事記下來。

## 決定與做法

- **兩個工具**：`list_todos`（只讀；要做的或已結束的）與 `add_todo`（一次一件，一句話，最多 300 字），都呼叫既有的 `TodoService`，規則和網站一樣。
- **`add_todo` 直接寫入，不用提議**：它只新增、不動現有的內容，和 `create_note`、`add_to_inbox` 一樣。只能讀的連線被拒絕，什麼都不寫。
- **不能標成做完、改字或刪除**：那是改現有的內容，由擁有者在網站上做。
- 不檢查重複，工具的說明請 AI 不確定時先用 `list_todos` 看。
- 授權頁說明能讀與能改什麼的兩句都寫到待辦。API 與資料庫不變；CLI 沒有待辦的指令。
