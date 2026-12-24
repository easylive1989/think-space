# Claude connector Task 1（OAuth＋只讀工具）：實作計畫

設計：[2026-11-13-claude-connector-design.md](../specs/2026-11-13-claude-connector-design.md)。每一步先寫會失敗的測試。

1. shared：`describeElement`、`spaceBounds` 從 CLI 搬到 `shared/src/space-reading.ts`（CLI 改 import，行為不變）；`OAuthConnection` 型別。
2. domain：`domain/oauth.ts`：redirect URI 允許清單、PKCE S256 驗證、token 產生與 hash、到期、client 註冊的檢查。
3. SQLite schema v37 `oauth_clients`、`oauth_connections`；repository。
4. application：`OAuthService`（register、authorizeCheck、approve（記憶體裡的 code）、exchangeCode、refresh、authenticate、connections、disconnect、prune；epoch 檢查）。
5. HTTP：`/.well-known/*`、`/api/oauth/*`；全站的 Bearer 中介層不把 `tsa_` token 當成 API token（不算錯）；註冊限流。
6. MCP：`@modelcontextprotocol/sdk` 1.32.1，`/mcp`（Bearer：OAuth token 或 `THINK_API_TOKEN`；401 帶 `WWW-Authenticate`），11 個只讀工具。
7. web：`/oauth/authorize` 授權頁、登入頁的 `next`、帳號頁「已連線的 Claude」；vite 的 proxy 加 `/mcp`、`/.well-known`。
8. e2e：`connector`、`privacy`；文件（CLAUDE.md、`docs/connector.md` 給 Paul 的設定步驟）。

---

# Task 2、3（寫入）：實作計畫

設計見 spec 的「寫入」。每一步先寫會失敗的測試。

1. `shared/src/space-draft.ts`：把 CLI 的 `Draft` 搬過來（`SpaceDraft`，錯誤是 `DraftError`），加 `expect(id, version)`（用呼叫者給的版本當 `base`）與 `batch()`（atomic 的 `SaveBatch`）；CLI 的 `Draft` 繼承它，只多 `load`、`save`，`DraftError` 和 `CliError` 一樣輸出。`shared/test/space-draft.test.ts`。
2. OAuth 的寫入 scope：`domain/oauth.ts` 的 `WRITE_SCOPE`、`grantedScope(allowWrite)`、`canWrite(scope)`；`OAuthService.approve` 收 `allowWrite`、`authenticate` 回 `{ write }` 或 `undefined`、`connections()` 帶 `canWrite`；`POST /api/oauth/authorize` 收 `allowWrite`；metadata 的 `scopes_supported`。
3. 授權頁「也允許修改」、帳號頁「可讀可寫／只能讀」（web 單元測試）。
4. `/mcp`：`createMcpServer` 收 `canWrite`；閱讀區工具（`create_note`、`edit_article`、`move_article`、`create_folder`、`save_url`、`save_inbox_item`、`skip_inbox_item`），`read_article` 帶 `version`（`server/test/http-mcp.test.ts`）。
5. 白板工具（`create_space`、`add_to_space`、`update_card`），`read_space` 帶 `version`。
6. e2e：`connector` 加寫入的情境、`privacy` 加只讀 token 與訪客不能寫。
7. 文件：CLAUDE.md、`docs/connector.md`、AGENTS.md。
