# 0055. 規範由架構測試自動檢查

- 狀態：採用
- 日期：2026-11-26

## 背景

分層、bundle 邊界、樣式規範不能只靠自律。

## 決定與做法

**架構測試（2026-11-26，開發者的要求：規範由測試自動檢查，不靠自律）：** 用 vitest 跑在 `npm test` 裡，不用 ESLint；`scripts/arch/imports.ts` 用 TypeScript 的 parser 讀 import（分 `static`、`type`、`dynamic`）。失敗時列出哪個檔案、哪一行、違反哪一條。真的需要破例時加進測試裡的例外清單並寫明原因。
- `server/test/architecture.test.ts`：`domain/` 只 import `domain/`、`@think/shared`、`node:crypto`；`application/` 只 import `domain/`、`application/`、`@think/shared`、`zod`、`node:crypto`、`node:path`（型別也算，repository 介面放 `domain/repositories.ts`）；`infrastructure/` 不 import `http/`、`mcp/` 與組裝；`http/`、`mcp/` 不用 `infrastructure/`（例外：跨表讀取的型別、匯出的 zip、`upload_image` 的 `safe-fetch`）；`better-sqlite3` 只在 `db/`、`infrastructure/`、組裝與 `cli/`。
- `shared/test/workspaces.test.ts`：`shared/` 不 import 別的 workspace、不用 `node:` 與 `fractional-indexing` 以外的套件；`web/src`、`cli/src`、`server/src` 不互相 import（測試與 e2e 可以）；`trial/src` 只帶 `shared`、`server`；一律用 `@think/shared`，不用路徑。
- `web/test/bundle-boundaries.test.ts`（e2e `perf` 的快速版）：從 `main.tsx`、三種圖的編輯器、`SpaceRoute`、`PanelSlot`、`CanvasPage`、閱讀頁、書庫只沿著靜態 import 走，不能碰到不該下載的（Excalidraw、pdf.js、foliate-js、highlight.js、別種圖的編輯器、TipTap（首頁））；`AgentPanel`、`ai-key-vault`、`CanvasPage`、三種圖的頁面、`code-highlight` 只能用 `import()` 載入；大套件只在自己的地方 import；`diagram/` 不 import 任何一種圖。
- `web/test/tsx-rules.test.ts`：inline `style` 不設字型、不寫死字級、色碼與 px（用 `styles.css` 的 class 與 token）；`dangerouslySetInnerHTML` 只在先經過 DOMPurify 或跳脫的檔案（清單裡寫明在哪裡處理）；`web/src`、`shared/src` 沒有 `eval`、`new Function`；只有 icon 的按鈕一定有 `aria-label`。
- `shared/test/test-rules.test.ts`（2026-12-09，開發者的要求）：單元測試一定要跑到程式，不能只檢查常數的值（`expect(SESSION_TTL_MS).toBe(2_592_000_000)` 這種只是把值抄一遍）；例外（開模組時算出來的常數）寫在 `COMPUTED_CONSTANTS`。
