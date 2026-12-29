# 0132. 只同意心智圖的部分提議時不會繞成一圈，並證明

- 狀態：採用
- 日期：2026-12-29
- 相關：[0094 PDD Kit](0094-pdd-kit.md)、[0107 證明心智圖的節點不會不見](0107-mind-parents-proved.md)、[設計文件](../superpowers/specs/2026-12-02-ai-proposals-design.md)、[docs/pdd-kit.md](../pdd-kit.md)

## 背景

擁有者可以只同意 AI 提議的一部分。心智圖的搬移彼此有關：a 底下有 b、b 底下有 c，提議把 c 搬到中心、a 搬到 c 底下，只拒絕 c 的搬移，a、b、c 就繞成一圈。`declinedWith` 原本會找循環，但只沿著提議改到的節點往上找，經過沒改到的節點（b）就停了，所以沒發現。節點不會不見（`mindParents` 會剪開），但會掛到中心，不是擁有者同意的樣子。

## 決定與做法

- 「還有哪些要一起不做」的心智圖部分搬到 `shared/src/mind-declined.ts` 的 `mindDeclined`，看整張圖，並用 Lean 證明：拒絕的一定不做；原本沒有循環、沒有掛在不存在節點上的節點，寫入後也沒有；拒絕的本身就沒問題時不會多拒絕。最後一條讓「全部都不做」不能算對。
- `declinedWith` 多收一個 `board`（白板現在的元素）。伺服器同意時用資料庫裡的，網頁看提議時用這個分頁的，兩邊算出一樣的結果。
- 循環上要多拒絕哪一個搬移沒有規定，取先找到的。
- 要掛上去的節點在提議之後被刪掉時，照舊整份不寫入（`changed_since`），不會默默少做一部分。
- 證明共用的引理（往上走的路、循環有多長）放在 `shared/src/ways.lean`。
- 沒有證明的：`declinedWith` 怎麼組出輸入，與其他白板的規則，由 `shared/test/board-proposal.test.ts` 測；整個流程由 `server/test/http-agent-mind.test.ts` 測。
