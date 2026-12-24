# 0067. 版號是 commit 的台北日期加 short sha

- 狀態：採用
- 日期：2026-12-09

## 背景

要知道網站跑的是哪一版。

## 決定與做法

- 版號（2026-12-09，開發者的要求）：`2026.12.08-788aed1`，commit 的台北日期加 short sha（同一個 commit 在哪裡 build 都一樣；凌晨 4:00 部署的通常是前一天的 commit）。`web/vite-version.ts` 的 `siteVersion` 在 build 時寫進網頁（`vite.config.ts` 的 `__VERSION__`），不加 API；VPS 上 build 沒有 `.git`，由 `deploy.sh` 用同一個算法算好、`--build-arg THINK_VERSION` 傳進 Dockerfile，沒有 git 也沒給是 `dev`。顯示在設定頁分類欄最下面（授權與隱私權政策下一行，`shell/version.ts` 的 `versionLabel`：「版本 2026.12.08 · 788aed1」），e2e 在 `settings`。
