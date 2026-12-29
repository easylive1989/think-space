---
name: think-space-research
description: Search and read the user's Think Space with the `think` CLI to find what they already wrote or saved — cards in spaces, articles and notes, highlights, books — and follow mentions between them. Use when the user asks 找、查、搜尋、我之前記過／存過什麼、Think Space 裡有沒有關於某主題的東西、整理我對某主題的筆記, or wants an answer or piece of writing based on their own notes. Read-only.
---

# 在 Think Space 裡找資料（`think search` 與讀全文）

使用者的 Think Space 有三種內容：space（白板，裡面是便利貼、嵌入、畫線卡、框與箭頭）、閱讀區（文章與筆記，markdown）、書庫與畫線。這個 skill 只讀不寫；要把找到的東西整理進 space 或筆記，改照 `think-space` skill 做。

先 `think whoami` 確認可以用（輸出的 `url` 是網站網址）。失敗時請使用者自己執行 `think login --url <他的 Think Space 網址> --token-stdin`（token 在網站的「帳號」頁「API token」新增），不要在對話裡要求或複述 token。

## 1. 搜尋

```
think search "<關鍵字>" [--kind space,card,article,book,highlight] [--limit <1–100>]
```

- 和網站上的搜尋是同一個：**用空白分開的每個詞都要出現**，不是語意搜尋，也沒有同義詞。所以一次只放一兩個核心詞，找不到就換說法多搜幾輪：同義詞、英文原文、作者名、書名、更短的詞。大小寫、全半形、繁簡都不用分開搜。
- 3 個字以上的詞依相關程度排序；全部是 1、2 個字的詞時只是依最近修改排，結果比較雜，盡量用長一點的詞。
- `--kind` 只留需要的種類，輸出比較短：只找筆記用 `--kind article`，找讀過的書裡的句子用 `--kind highlight`，找白板上的想法用 `--kind card`。
- `--limit` 是每一種最多幾筆（預設 30，最多 100）。結果剛好等於上限時，可能還有更多：加大 `--limit` 或加一個詞縮小範圍。
- 結果是 JSON：`spaces`（只比對名稱）、`elements`（space 裡的卡片）、`articles`、`books`（只比對書名與作者，不搜內文）、`highlights`（畫線：引文、出處、位置）。每筆的 `snippet.text` 只是比對到的那一段，**不是全文**。完整格式見 repo 的 `docs/cli.md` 的「`think search` 的輸出」。
- 輸出太長時用 jq 只留要的欄位（有 jq 的話），例如：

  ```
  think search "錨定效應" | jq '{
    spaces: [.spaces[] | {id, name}],
    cards: [.elements[] | {id: .element.id, space: .element.spaceName, spaceId: .element.spaceId, text: .snippet.text}],
    articles: [.articles[] | {id: .article.id, title: .article.label, folder: .article.folderPath, text: .snippet.text}],
    highlights: [.highlights[] | {id: .highlight.id, from: .highlight.label, quote: .highlight.quote}]
  }'
  ```

## 2. 讀全文

- 文章與筆記：`think article read <文章 id>`，全文在 `article.body`（`jq -r .article.body` 只拿內文）。
- 卡片：搜尋結果只有片段，要全文就讀它所在的 space：`think read <spaceId> --full`，再找那個元素 id（`jq '.elements[] | select(.id == "<元素 id>")'`）。
- 整個 space：`think read <space> --full`。框（`kind: "frame"`）的名字是分類，`frameId` 相同的卡是同一組；箭頭（`from`、`to`）是使用者畫的關係，這些常常比單張卡更能看出使用者怎麼想。
- 畫線：`highlight.quote` 是引文開頭，`label` 是出處（書名或文章標題加位置）；`doc` 說它在哪本書（`kind: "book"`）或哪篇文章，`placements` 是放了這段畫線卡的 space。文章的畫線可以 `think article read <doc.id>` 看上下文；有電子書檔的書用 `think book read` 讀那一頁或那一章。

## 3. 順著關聯找

- 卡片結果的 `relations`：`mentions`（它提到的）、`mentionedBy`（提到它的）、`arrows`（箭頭連著的），每筆有 `id`、`spaceId`、`spaceName`、`label`，可以直接 `think read <spaceId> --full` 讀。
- 文字裡的提及寫成 `[[id|顯示文字]]`；`think read` 每個元素的 `mentions`、`think article read` 的 `mentions` 是這些 id。id 可能是元素、space、文章、書或畫線：space id 用 `think read <id>`，文章 id 用 `think article read <id>`；同一個 space 裡的元素在 `think read` 的輸出裡找得到；其他的用顯示文字再 `think search` 一次。
- 一張共用卡在好幾個 space：`element.placements` 列出每個 space 與各自的元素 id。

## 4. 搜尋不到時瀏覽

- `think spaces`、`think groups`（首頁的分區）：從名稱猜哪個 space 相關，再 `think read`。
- `think folders`、`think articles --folder <資料夾>`、`think articles --unfiled`：閱讀區的資料夾樹與文章清單（不含內文）。
- 搜不到的東西：圖片、Excalidraw 自己的文字工具寫的字（箭頭上的標籤除外）、書的內文、收件匣還沒存的條目（`think inbox` 另外看）。

## 回報

- 先回答使用者的問題，再列出處，不要整段貼 JSON。引用時寫出是哪個 space 或哪篇文章，並附網址：space 是 `<網站>/s/<spaceId>`，某張卡是 `<網站>/s/<spaceId>?focus=<元素 id>`，文章是 `<網站>/read/<文章 id>`，書裡的畫線是 `<網站>/books/<書 id>?at=<畫線 id>`、文章裡的是 `<網站>/read/<文章 id>?at=<畫線 id>`（`<網站>` 是 `think whoami` 的 `url`）。
- 分清楚「使用者自己寫的」（便利貼、筆記）和「存下來的別人的文章或書裡的畫線」。
- 搜了幾輪都沒有，就說沒找到、列出試過的關鍵字，不要用自己的知識假裝是使用者的筆記。
- 之後要寫回 Think Space（例如把結論做成筆記、在卡片裡提及找到的東西），用 `[[id|顯示文字]]` 提及來源，照 `think-space` skill 的規則寫。
