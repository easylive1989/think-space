# 0133. 白板存檔的版本檢查抽成一個函式，並證明

- 狀態：採用
- 日期：2026-12-29
- 相關：[0094 PDD Kit](0094-pdd-kit.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

白板每次存檔都由 `planSave` 決定哪些元素寫入、寫成第幾版。「任何一方都不能默默蓋掉另一方」靠的就是它，原本只有測試。

## 決定與做法

- 判斷搬到 `server/src/domain/save-versions.ts` 的 `saveVersions`，用 Lean 證明：帶 `base` 時，版本和伺服器不同的一定拒絕，相同的一定不拒絕；每次寫入版本剛好加一；`atomic` 時有一個被拒絕就全部不寫；沒被拒絕的一定會寫（刪除則是有東西可刪時）。最後一條讓「什麼都不寫」不能算對。
- `base` 一律和存檔前伺服器的版本比，不和同一次存檔裡自己先寫的比。同一個元素出現兩次時，`atomic` 才不會只寫一半。API 本來就不收重複的 id，所以網頁上沒有差別。
- 沒有證明的：讀寫 SQLite、`planSave` 怎麼把答案換成要寫的元素、別的白板的元素（`element_in_other_space`），由 `server/test/domain/canvas.test.ts` 測。
