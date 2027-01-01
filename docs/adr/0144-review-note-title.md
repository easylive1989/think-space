# 0144. 回顧筆記的標題由網站取，固定是日期

- 狀態：採用
- 日期：2027-01-01
- 相關：[0097](0097-review-chat.md)（和 AI 一起回顧；這份取代其中「標題由 AI 取」的做法）

## 背景

`save_review_note` 的標題由 AI 每次自己取，格式不一致：多數是「12/28 回顧」，有的加了主題，有一篇沒有日期，看起來像前後一天的回顧分成了兩份。

## 決定與做法

- 標題由程式取：「12/29 回顧」，日期是回顧的那一天（不是寫的那一天），不加主題。規則在 `domain/review-chat.ts` 的 `reviewNoteTitle`。
- `save_review_note` 不再收 `title`；AI 還是給了也不理。
- 同一天另存一篇（`new: true`）加上編號：「12/29 回顧（2）」。
- 同一天再存一次只換內文，標題不動。以前的筆記不改。
- 測試：`server/test/domain/review-chat.test.ts`、`server/test/http-review-chat.test.ts`；e2e：`review-chat`、`review-todos`。
