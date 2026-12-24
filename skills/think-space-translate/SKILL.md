---
name: think-space-translate
description: Translate an article in Think Space's inbox into Traditional Chinese (台灣用語) with the `think` CLI — on the server with the owner's AI API key taken from an environment variable (the server stores no key), or, when that key is missing or out of quota, translate it yourself (or with a local model) and upload it. Use when the user asks to 翻譯文章、把這篇翻成中文、用本機模型翻譯、上傳譯文.
---

# 翻譯 Think Space 的文章

文章（閱讀區的網頁文章或筆記）翻成繁體中文後，**譯文直接取代原文**（標題與內文，`version` 加一），原文不保留；需要原文就重新剪輯或存一次那個網址。

先照 `think-space` skill 設定好 CLI（`think whoami` 能連上）。文章可以用 id 或標題指定。

**伺服器只翻收件匣裡的文章**（2026-11-24：文件裡的不翻，回 `not_in_inbox`）：`think inbox` 列出收件匣，抓了全文的有 `article.id`；只有摘要的先 `think inbox save <id>` 抓全文，或用 `think article save <網址>`（不給 `--folder`）存進收件匣。翻好後由使用者決定要不要放到文件（`think inbox keep`）。

## 方法一：伺服器翻（優先）

```
THINK_ANTHROPIC_KEY=<key> think article translate <文章>
```

伺服器**不存** AI key（2026-11-18）：key 從環境變數讀，只送網站「設定 › AI」翻譯選的那一家的那把：`THINK_ANTHROPIC_KEY`（Claude）、`THINK_OPENAI_KEY`（OpenAI）。key 只隨開始翻譯的那個請求送出，伺服器用到翻完就丟掉。環境裡已經有就直接跑；沒有就**不要**向使用者要 key 貼到對話裡、也不要把 key 寫進檔案或指令的參數，改用方法二。

伺服器用網站「設定 › AI」裡翻譯選的模型與 effort 翻，進度印在 stderr，翻完印出換成中文的文章（JSON 的 `article`、`url`）。翻譯時文章被改過就失敗、不改文章。失敗時 exit code 1，stdout 的 JSON 有 `error`：

- `no_api_key`：環境變數沒有需要的那把 key（JSON 的 `env` 是要設的變數名稱）。
- `rate_limited`：用量到上限。
- `invalid_key`：key 不能用。
- `refused`、`error`：可以再試一次。

前三種改用方法二。

## 方法二：自己翻（或用本機模型），再上傳

1. 讀原文，記下 `article.version`：

   ```
   think article read <文章>
   ```

2. 把 `article.title` 與 `article.body`（markdown）翻成繁體中文，規則見下方。長文章照段落分批翻，最後依原本的順序接起來，段落之間空一行。
3. 上傳，`--base` 是第 1 步讀到的 version：

   ```
   think article translation set <文章> --base <version> --title "<中文標題>" --file zh.md
   ```

   - 譯文也可以用 `--stdin` 或 `--text` 給；不給 `--title` 就沿用原本的標題。

上傳會取代文章的原文。文章在第 1 步之後被改過就是衝突（exit code 3），什麼都不寫，重讀再翻。伺服器也會檢查原文裡每個提及 `[[id|…]]` 在譯文裡都還在，少了就拒絕（`error: mentions_changed`，`missing` 是少掉的 id）。這時要補回去；確定是故意的才加 `--force`。

## 翻譯規則（和伺服器用的相同）

- 翻成**台灣用語的繁體中文**。忠實、自然，不摘要、不刪減、不加自己的話。
- markdown 結構完全照原文：標題、清單、引用、表格、粗體斜體、段落都一樣多、一樣的順序。
- 下面這些**一個字都不改**，整段照抄：
  - 程式碼區塊（```` ``` ```` 之間）與行內 `` `code` ``
  - 提及 `[[id|顯示文字]]`（整段，包括顯示文字；表格裡是 `[[id\|顯示文字]]`）
  - 圖片 `![…](…)`、連結的網址 `(…)` 與裸網址；連結的文字 `[文字]` 要翻
  - 跳脫的 `\[[`、`\{{`
  - 變色的記號 `{{red|` 與 `}}`；中間的字要翻
  - YouTube 逐字稿每段開頭的粗體時間（例如 `**1:05**`），以及 `## Transcript` 這個標題（閱讀頁靠它找逐字稿）
  - HTML 標籤（例如 `<br>`）
- 專有名詞或術語在每一批第一次出現時，後面用括號附原文，例如「注意力機制（attention）」。
- 原文已經是繁體中文就照抄；簡體中文就轉成台灣用語的繁體中文。

完成後回報文章的網址（`url`）與中文標題。
