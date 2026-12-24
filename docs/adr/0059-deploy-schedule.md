# 0059. 每天凌晨 4:00 部署，不是每次合併就部署

- 狀態：已移除（2026-12-24，由 [0100](0100-deploy-on-merge.md) 取代）
- 日期：2026-11-29

## 背景

每次合併就部署太頻繁。

## 決定與做法

- GitHub Actions（`.github/workflows/deploy.yml`；2026-11-29 起，開發者的要求，不再每次合併就部署）：
  1. 每次 push 與 PR：跑 typecheck、四個 workspace 的單元測試、部署腳本檢查。
  2. 部署只在每天台北凌晨 4:00 的排程（`schedule`，網站已經是 `main` 最新的 commit 就跳過）與在 Actions 頁面手動「Run workflow」（`workflow_dispatch`，選 `main`，一定部署）：測試通過後 ssh 到 VPS，在 VPS 上 build 並換版。
  3. 失敗會自動回滾。
