# P4 效能驗收結果

日期：2026-10-26
量測：`npm run e2e -w web -- perf`（`web/e2e/scenarios/perf.ts`）

## 環境

- MacBook Pro M3 Pro、18 GB RAM
- Google Chrome 155，由 playwright-core 以 headless 模式驅動，視窗 1440×900
- 前端 production build（`vite build` + `vite preview`）；後端為本機 Node + SQLite，不連 Notion
- 資料：一個 space，內含 450 張便利貼、50 張約 2000 字的 markdown 文字卡、20 個框、100 條綁定在卡片上的箭頭，透過真實 API 存入與讀出

## 結果（3 次平均）

| 項目 | 目標 | 結果 | P1 spike（參考） |
|---|---|---|---|
| 從開始導覽到第一張卡片出現 | ≤ 1000 ms | **425 ms**（416–430） | 170–187 ms（沒有 API 與資料轉換） |
| 放大後用滾輪平移 | ≥ 50 fps | **60 fps**，最慢一幀 17 ms | 60 fps |
| 縮到全景（約 330 張卡片在畫面上）後平移 | ≥ 50 fps | **60 fps**，最慢一幀 17 ms | 60 fps |
| 在 2000 字文字卡內打字 | ≤ 50 ms | **7.9 ms**，最大 16 ms | 7.3–7.9 ms |

全部達標。載入比 spike 多出約 240ms，這段時間花在呼叫 API、轉換 670 個元素，以及 Excalidraw 的 chunk 改為 lazy-load。

## 注意

- 與 P1 相同，headless 量不到 GPU 把畫面畫到螢幕上的成本。請在自己的 Chrome 視窗開一個大 space 實際操作確認。
- Excalidraw 最小縮放是 10%，這個版面（約 15000×14000）沒辦法一次顯示全部 500 張卡片，所以全景測的是畫面上約 330 張卡片的情況。
