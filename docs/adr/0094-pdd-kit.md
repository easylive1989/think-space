# 0094. 開發工具加上 PDD Kit（形式驗證的 Claude Code plugin）

- 狀態：採用
- 日期：2026-12-22
- 相關：[docs/pdd-kit.md](../pdd-kit.md)

## 背景

開發者要把 [PDD Kit](https://github.com/githubnext/pdd-kit) 裝進專案。PDD Kit 給 coding agent 寫規格、證明程式符合規格的 skill 與工具。它的安裝程式是裝在使用者帳號（`~/.local/bin/pdd-kit` 與使用者層級的 Claude Code plugin），沒有「裝在 repo 裡」的寫法。

## 決定與做法

- 用 Claude Code 的專案設定 `.claude/settings.json`：`extraKnownMarketplaces` 宣告 `githubnext/pdd-kit`，`enabledPlugins` 啟用 `pdd-kit@pdd-kit`。開這個 repo、信任資料夾的人都會被問要不要裝，不用每個人自己加 marketplace。
- `pdd-kit` 指令（plugin 的 MCP server 與 hook 用到）每台電腦用 `install.sh --minimal` 裝一次，不放進 repo、不加 npm 依賴：它是開發工具，不是產品的一部分，也不該影響 `npm ci` 與部署。
- 不加會自動跑安裝程式的 hook：在別人的電腦上自動 `curl | bash` 太侵入。
- 規格、證明與 PDD Kit 產生的 `plans/`、`research/`、CI 檢查，等真的驗證某個功能時再照一般流程（先確認、PR、測試全過）加進來。
