# 文章裡的白板（2026-11-27）

Paul：「可以讓白板選擇用 embed 的方式放在文章中嗎」。

## Paul 的決定

1. 文章裡的白板**只能看**：一開始是封面（或類型的示意圖）、名稱與類型；按「展開」才在文章裡載入可以平移、縮放的唯讀白板。要改就「打開白板」。
2. 五種白板都支援（自由白板、心智圖、流程圖、類別圖、系統循環圖）。
3. 入口只在 `[[` 提及：候選清單裡白板那一列有「嵌入」（或 Shift+Enter）。編輯工具列沒有新按鈕。
4. markdown 存成一段特殊引言 `> [!BOARD] [[<白板 id>|]]`。
5. 訪客（公開文章）：白板是公開的才看得到、能展開；隱藏、刪除、不存在的一律「找不到這個白板」。（Paul：之後可能會拿掉公開功能。）
6. 展開後高 480px（手機 420px），寬度跟文章一樣，可以全螢幕。

## 格式

`shared/src/board-embed.ts`：一行的引言，`[!BOARD]` 加上一個沒有名稱的提及。

- 因為是提及：白板的「被提到」列出這篇文章（`element_links`）、名稱與類型照 `lookup` 畫（改名不用改文章）、訪客的規則和所有提及一樣（看不到的是 `private`）。
- 在 GitHub、Obsidian 是一段引言；匯出時換成連到 zip 裡那個白板檔的連結，名稱用檔名（`domain/export.ts`：沒有名稱的提及用檔名）。
- 搜尋與大綱不出現（`markdown-text.ts`），翻譯的 `protect` 整行保護。
- 不完全符合（有名稱、多一行、後面有字）的就是一般引言。

## 閱讀

- `cards/markdown.ts`：`renderMarkdown` 先把那一行的提及換成 `board:<id>`（提及在 marked 之前就變成連結了），blockquote renderer 畫成空的 `<div class="board-embed" data-board-embed="<id>">`。
- `reader/ArticleView.tsx` 每次畫完找出這些位置，用 portal 放 `reader/BoardEmbed.tsx`；展開的記在文章裡的位置，重畫（提及查到名稱、存檔）不會收起。畫線的文字（`highlights/article-anchor.ts`）略過 `.board-embed` 裡的字。
- `BoardEmbed`：封面或 `BoardArt`、類型 icon（`ui/board-icons.tsx`，和白板卡共用）、名稱，「展開／收起」「打開白板」（走文章的 `onMention`），展開時「全螢幕」（`requestFullscreen`）。

## 展開：`/embed/<id>`

- 一個網站自己的 iframe（`frame-ancestors 'self'` 本來就允許），裡面是 `embed/EmbedBoard.tsx`：`SpaceRoute` 包在 `ViewOnly`（`auth/auth.tsx`：`owner` 一律 false），所以擁有者看到的也是訪客的唯讀畫面；沒有導覽列。伺服器不用改，API 照 cookie 回答，訪客看不到的就是「找不到這個白板」，和 `/s/<id>` 一樣。
- 好處：打開文章完全不下載任何白板的程式；展開時只下載那一種（Excalidraw 只有自由白板）。
- 框裡點到的東西（提及、連結）不在框裡開：`Router` 的 navigate 與同源連結的點擊都變成 `postMessage({ type: "think:open", to })`，只送給自己的 origin；文章頁只收來自那個 iframe、同 origin、`to` 是站內路徑的（`embed/embed-messages.ts`），再用 wouter 打開。

## 編輯

- `cards/board-embed-node.ts` 的 `BoardEmbedNode`（atom block）：`ArticleQuote.parseMarkdown` 認得那段引言就交給它，存回同一段引言；畫成一行「類型 名稱」（`mentionResolver` 查），有「轉成提及」「移除」。從閱讀檢視複製（`div[data-board-embed]`）貼回編輯器還是白板。
- `cards/mention-suggest.ts` 的 `embedBoards`（只有文章編輯器開）：`MentionMenu` 的白板列多「嵌入」按鈕，Shift+Enter 也是；`putBoardEmbed` 拿掉打的 `[[…`、在那裡放白板（段落從中間切開）。

## 測試

- 單元：`shared/test/board-embed.test.ts`、`web/test/board-embed.test.ts`、`web/test/embed-messages.test.ts`、`article-highlights`（白板的字不算）、`server` 的 `translation`、`export`。
- e2e：`article-board`（從 `[[` 嵌入、存回引言、打開文章不下載白板程式、展開唯讀、框裡的提及在文章頁打開、打開白板、四種圖各只下載自己的程式、被提到、改名、刪除、手機）；`privacy`（訪客：公開的能展開，隱藏、刪除、不存在的卡片與 `/embed/<id>` 一模一樣，沒有洩漏）；`export`（連到白板檔）；`perf`（有 3 個白板的文章 1 秒內，擁有者與訪客，展開前不下載白板程式）。
