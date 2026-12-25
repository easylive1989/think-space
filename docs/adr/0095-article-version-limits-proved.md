# 0095. 證明刪除舊版本的規則，新舊改看存入的順序

- 狀態：部分取代（CI 現在會檢查證明，見 [0108](0108-proofs-in-ci.md)）
- 日期：2026-12-22
- 相關：[0064 文章的版本歷史](0064-article-history.md)、[0094 PDD Kit](0094-pdd-kit.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

`versionsToDrop` 決定一篇文章的哪些舊版本要刪，寫錯會刪掉擁有者還想要的內容。它是純函式、規則清楚，適合當第一個用 PDD Kit 證明的函式。

證明之後的審查找到一個原本就有的問題：交給它的清單照 `kept_at`（伺服器的時鐘）排。時鐘往回跳、而且已經到上限時，剛存的版本會被當成最舊的刪掉。

## 決定與做法

- 規則不變，寫成 `//@ ensures` 並用 Lean 證明：最新的一定留、從最舊的刪、最多 30 版、合計最多 2,000,000 bytes（一樣的段落只算一次，只剩一版時可以超過）、不多刪。
- `versionsToDrop` 與它的上限搬到 `server/src/domain/article-version-limits.ts`：驗證器要求檔案裡的每個函式都要證明，而且只接受一部分的 TypeScript。`keepsVersion` 留在 `article-history.ts`，沒有證明。
- 清單改照 `rowid`（存入的順序）排，不看時鐘。畫面上的版本清單照舊依時間排。
- 證明不包含 SQL，也假設 LemmaScript 翻譯正確；清單的順序由 `server/test/http-article-history.test.ts` 測。
- CI 還沒有檢查證明：驗證器約 4 GB，要另外決定。改這個檔案時照 [docs/pdd-kit.md](../pdd-kit.md) 手動檢查。
