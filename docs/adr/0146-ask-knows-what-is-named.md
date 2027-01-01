# 0146. 告訴 AI 指定的東西是什麼、用哪個工具讀

- 狀態：採用
- 日期：2027-01-01
- 相關：[0060](0060-ask-ai.md)（問 AI）、[0085](0085-one-ai-entry.md)（唯一的 AI 入口）、`server/src/domain/ask-within.ts`、`server/src/application/agent-tools/site-tools.ts`

## 背景

開發者用 @ 指定一本電子書問 AI，AI 一直說「讀不到（工具回報找不到文章）」，書其實讀得到：它拿書的 id 去用讀文章的 `read_other_article`。訊息裡只寫了指定的 id，沒說是書；工具也只回「找不到文章，用 search 找 id」。對話串只留回答、不留工具的結果，所以之後的問題看到自己說過讀不到，可能照著再說一次。

## 決定與做法

- **指定的東西一行一個，寫明種類與工具**：`describeNamed` 寫成「- <id>：書，用 read_book 讀」。種類由 `site-tools.ts` 的 `namedKind` 查（電子書、紙本書、文章（含指定的收件匣文章）、白板、卡片、畫線）；查不到的只寫 id。不寫標題：那是使用者的內容，不放進我們寫的說明裡。
- **工具拿到別種東西的 id 時說該用哪個工具**：`read_other_article`、`read_other_space`、`read_book` 找不到時先查那個 id 是什麼，是別種東西就回「「<id>」是書，不是文章：請改用 read_book 讀。」，步驟寫「用錯工具：這是書，不是文章」。真的不存在的，和沒指定的收件匣文章，照舊說找不到。
- 不讓 `read_other_article` 自己改去讀書：書要分章、帶目錄與接著讀的位置，回傳的形狀不一樣。
- **之前說過讀不到的要重讀**：問 AI 與文章、白板上的 AI 的規則多一條 `READ_AGAIN`。
- 畫面不變。e2e：`npm run e2e -w web -- ask-book`。
