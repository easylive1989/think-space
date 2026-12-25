# 0105. 證明資料夾搬移不會造成循環

- 狀態：採用
- 日期：2026-12-25
- 相關：[0094 PDD Kit](0094-pdd-kit.md)、[0095 證明刪除舊版本的規則](0095-article-version-limits-proved.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

資料夾搬進自己底下，會和裡面的文章一起脫離資料夾樹，擁有者就找不到它們。擋下這種搬移的是 `moveFolder` 裡一段往上找的迴圈，它還有一個不明顯的條件：步數上限要夠大，不能在找到之前就停，又要在樹已經壞掉時停得下來。

## 決定與做法

- 迴圈搬到 `server/src/domain/folder-loop.ts` 的 `wouldLoop` 並用 Lean 證明，`moveFolder` 呼叫它，行為不變。輸入改成「每個資料夾在哪個資料夾裡」的 `Map`：驗證器保證翻譯忠實的寫法不包含 `ReadonlyMap` 與物件的 `undefined` 比較。
- 規則寫在搬完之後的樹上，不只描述迴圈：放行的搬移不會讓沒有循環的樹出現循環，擋下的搬移一定會造成循環。
- 往上的路最多和「在別的資料夾裡的資料夾」一樣多步，也是證明的一部分（`climb_short`），所以步數上限不會太小。
- 沒有證明的：`moveFolder` 有沒有照著擋、組出 `Map` 的那幾行，由 `server/test/domain/folder.test.ts` 測。
