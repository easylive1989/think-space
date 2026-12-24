# 引言的顏色

2026-11-22，Paul 的要求：「文章有辦法加上 quote 格式嗎？然後希望 quote 有不同的顏色」。

## 現況

文章編輯工具列已經有「引言」（`> …`），但 icon 像清單，認不出來；引言只有一種樣子（灰色左線、灰字）。

## 要做的

1. 「引言」換成看得出是引言的 icon（引號）。
2. 引言可以選顏色：預設（灰）、藍、綠、紫、黃、紅。

## 存法（Paul 選的：GitHub 提示格式）

顏色寫成 GitHub 的 alert 語法，放在引言的第一行：

```markdown
> [!NOTE]
> 藍色的引言
```

| 顏色 | 記號 |
| --- | --- |
| 藍 | `[!NOTE]` |
| 綠 | `[!TIP]` |
| 紫 | `[!IMPORTANT]` |
| 黃 | `[!WARNING]` |
| 紅 | `[!CAUTION]` |

沒有記號就是預設的灰色。GitHub、Obsidian 都認得這個語法（匯出帶走時顏色不丟），CLI 與 connector 讀寫的就是這份 markdown，不用另外的 API。
記號只在引言第一行、整行只有它（前後空白可以，大小寫不分）才算；不然是一般的字。在 Think Space 裡**不顯示**「Note」「Warning」這類標題，只有顏色。

定義在 `shared/src/quote-color.ts`（`QUOTE_COLORS`、記號與顏色的對照、`quoteColorOf`）。

## 各處

- **畫面**（`web/src/cards/markdown.ts`）：marked 的 `blockquote` renderer 認出記號，拿掉那一行，畫成 `<blockquote class="quote quote-<顏色>" data-quote="<顏色>">`。閱讀檢視、訪客的公開文章、編輯器都是同一個。顏色是 `styles.css` 的 `--quote-*` token（左線用飽和色、底色淡淡的），暗色主題照現有 token。
- **編輯器**：TipTap 的 Blockquote 多一個 `color` attribute（`null` 是預設），`parseMarkdown` 讀第一段開頭的記號並拿掉，`renderMarkdown` 寫回第一行；`parseHTML` 讀 `data-quote`（複製貼上留得住）。
- **工具列**：游標在引言裡時，「引言」後面多一個「引言顏色」按鈕（跟文字顏色一樣的小色塊選單，最後是「預設」）。把整段變回內文時顏色跟著消失（node 沒了）。巢狀引言各自有顏色。
- **搜尋、大綱、摘要**（`shared/src/markdown-text.ts`）：引言第一行只有記號時那一行變成空的，不出現 `[!NOTE]`。
- **翻譯、文章 AI 改寫**：`protect` 把記號換成佔位符，模型不會把它翻成 `[!注意]`。
- **匯出**：markdown 原樣，記號保留（單元測試確認）。
- **HTML 文章**：不受影響。
- 卡片（便利貼）是純文字，沒有引言，不動。

## 測試

e2e（`article-editing`，Paul 確認）：
1. 游標放在引言裡，從「引言顏色」選紅色，引言變紅；按完成、重新整理後還是紅的。
2. 選回預設顏色記號就拿掉；用引言按鈕把整段變回內文，顏色一起拿掉。
3. 用 API 寫進帶顏色的引言，閱讀檢視畫成該顏色，看不到 `[!…]` 記號字。
4. 公開文章的訪客頁一樣畫出顏色。
5. 手機上的工具列也選得到引言顏色。

單元測試：記號的解析、markdown 來回（編輯器讀進再寫出不變）、`renderMarkdown`、`markdownAsText`、`protect`、匯出。
