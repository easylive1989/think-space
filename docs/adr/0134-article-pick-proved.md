# 0134. 文章只套用選到的修改，並證明

- 狀態：採用
- 日期：2026-12-29
- 相關：[0094 PDD Kit](0094-pdd-kit.md)、[設計文件](../superpowers/specs/2026-12-02-ai-proposals-design.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

擁有者可以只套用 AI 對文章的部分修改。`articlePicked` 把沒選的段落維持原樣、選的換成新的，再組回一篇；組錯就會改到沒同意的段落。

## 決定與做法

- 找出不同的地方、組回文章這兩步搬到 `shared/src/block-pick.ts`（`blockRuns`、`pickBlocks`），用 Lean 證明：不同的地方以外，兩邊的段落都一樣；選的換成新的，沒選的與中間的段落不動；全不選就是原本的，全選就是提議的。
- 最長共同部分（LCS）的表不證明：它只給「怎麼走」的建議，`blockRuns` 自己再比對一次，建議錯了頂多多標幾處不同，不會漏掉不同的地方。
- 沒有證明的：文章怎麼切成段落、CRLF、組回文字時的換行，由 `shared/test/article-diff.test.ts` 測。
