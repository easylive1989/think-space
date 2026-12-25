# 0072. 每日回顧的開關與時間

- 狀態：已移除（2026-12-25，見 [0102](0102-daily-review-removed.md)）
- 日期：2026-12-12
- 相關：部分取代 [0071](0071-daily-review.md) 的「每天台北 5:00」

## 背景

「回顧功能要加個開關，讓使用者在設定頁選擇要不要產生，什麼時候產生」。

## 決定與做法

- 設定 › 閱讀最上面的「每日回顧」（`web/src/pages/ReviewSettings.tsx`）：「每天產生回顧」開關與「產生的時間」（整點，台灣時間），改了馬上存。存在伺服器 `meta` 的 `review.settings`（`{ enabled, hour }`，沒存過是開著、5 點），所有裝置共用；`GET`／`PUT /api/settings/review`（只有擁有者，訪客同一個 401，只讀 token 只能 GET，試用版 404、沒有這一區）。
- 時間的規則（`domain/daily-review.ts`）：中午以前（0–11 點）產生的是前一天的回顧；中午以後（12–23 點）產生的是當天到那個時間為止的，之後打開的算進隔天（`reviewDayOf`、`dayBounds` 把一天的起點移到前一天的那個時間）。`reviewDue` 找最近一次輪到的時間，所以伺服器沒開著時開起來補那一次。
- 關掉時不產生回顧，`POST /api/views` 照樣 204 但不記錄。
- e2e 在 `daily-review`（設定的開關、時間、重新整理與另一台裝置）、`privacy`、`trial`；照時間產生、關掉不記錄在 `server/test/http-daily-review.test.ts`。
