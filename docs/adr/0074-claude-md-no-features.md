# 0074. CLAUDE.md 不寫功能，功能怎麼運作搬到 docs/architecture.md

- 狀態：採用
- 日期：2026-12-12
- 相關：接著 [README](README.md) 開頭「`CLAUDE.md` 只留架構、開發流程與品質要求」（#339）

## 背景

開發者：「claude.md 不需要提功能相關的事情」，並要照網路上 CLAUDE.md 的最佳實踐優化。#339 把各功能的歷史搬進 ADR 之後，CLAUDE.md 還留著白板與元素、版本與 revision、提及、AI、網頁安全的細節，以及只針對書庫、四種圖的效能指標與隱私的 route 清單。這些是功能怎麼運作，不是每次對話都要讀的規則。

## 決定與做法

- `CLAUDE.md` 只寫和開發者合作的方式、品質要求的原則、指令、部署與架構原則（分層、架構測試、樣式、介面文字、網頁安全的原則）。
- 功能的資料模型與做法搬到 [docs/architecture.md](../architecture.md)：效能指標、隱私的細項、白板與元素、版本與 revision、提及、共用的文字處理、AI、網頁的安全。內容照搬，沒有改規則。
- 照 Anthropic〈Using CLAUDE.md files〉與 HumanLayer〈Writing a good CLAUDE.md〉的建議：CLAUDE.md 要短（每次對話都會載入，指令太多會被忽略）、只放幾乎每個工作都用得到的規則，其餘用「漸進揭露」：開頭列出各份文件與何時要讀；已經有測試自動檢查的規則不在 CLAUDE.md 逐條列。
- 測試的設定與架構測試的逐條規則搬到 [docs/testing.md](../testing.md)；部署只留一段，細節在 [docs/deploy.md](../deploy.md)。
- 之後新功能的細節寫進 ADR 或 `docs/architecture.md`，不寫進 `CLAUDE.md`。
