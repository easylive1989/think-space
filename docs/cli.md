# `think`：Think Space 指令列工具

`think` 讀寫你的 Think Space（沒有預設的網址，先用 `think login` 或 `THINK_URL` 設定），主要給 AI agent 使用（Claude Code、Gemini CLI、Codex 都可以），人也可以直接用。

- 輸出都是 JSON（stdout）。
- 錯誤說明寫在 stderr（繁體中文）。
- exit code：0 成功、1 錯誤、3 衝突。

## 安裝與設定

```bash
bash cli/scripts/install.sh       # build、安裝成全域指令 think、把 skills 連結到 ~/.claude/skills/（Claude Code）與 ~/.agents/skills/（Codex）
think login --url https://<你的網址> --token-stdin   # 貼上 token，按 Ctrl-D
think whoami
```

- token 是「帳號」頁「API token」新增的（多帳號，2026-11-13：每個帳號各自新增，可以有很多把，例如 CLI 一把、新聞 AI 一把，用不到就撤銷），或主帳號在伺服器設的 `THINK_API_TOKEN`。token 等同那個帳號的擁有者，只在那個帳號的網址有效，不要外流。網址要是 `https://`，不然 token 會明文傳送（只有本機或內網的開發伺服器例外：`localhost`、`127.x`、`host.docker.internal`、`10.x`、`192.168.x`、`172.16–31.x`）。
- `think login` 會把 token 存在 `~/.config/think-space/config.json`（權限 600）。
- 也可以用環境變數 `THINK_URL`、`THINK_TOKEN`，環境變數優先；`THINK_CONFIG` 可以指定設定檔的位置。
- AI key（2026-11-18）：伺服器不存任何 AI key，`think article translate` 從環境變數讀：`THINK_ANTHROPIC_KEY`（Claude）、`THINK_OPENAI_KEY`（OpenAI）。只送網站「設定 › AI」翻譯選的那一家的那把，只隨開始翻譯的那一個請求送出（`X-Think-Key-*` header），伺服器用到那次翻譯結束就丟掉。key **不會**寫進設定檔，也不要寫進 shell 的歷史紀錄或 commit；和 token 一樣只在 `https://`（或本機）的網址送。沒設需要的那把時，指令會說要設哪個環境變數（JSON 的 `error` 是 `no_api_key`、`env` 是變數名稱）。
- skills 是 repo 裡 `skills/` 的符號連結，`git pull` 後就是新版；新增的 skill 要再執行一次 `bash cli/scripts/link-skills.sh`（`install.sh` 也會做）。已經有同名、不是這個 repo 的 skill 不會被蓋掉；以前連過、現在 repo 裡已經沒有的 skill（2026-12-11 拿掉的畫圖 skill）的連結會順便刪掉。
- 移除：`bash cli/scripts/uninstall.sh`。

## 指令

| 指令 | 作用 |
|---|---|
| `think login --url <網址> --token-stdin` | 從標準輸入讀 token，驗證後存下設定（`--token <token>` 也可以，但會留在 shell 歷史紀錄） |
| `think whoami` | 確認 token 可用 |
| `think spaces` | 列出 space |
| `think space create <名稱>` | 建立 space |
| `think space rename <space> <新名稱>` | 改名 |
| `think space delete <space>` | 刪除 space（軟刪除） |
| `think space group <space> <group>` / `think space group <space> --none` | 把 space 放進 group（首頁上的分區）／移出 |
| `think groups` | 列出 group 與各有幾個 space |
| `think group create <名稱>` | 建立 group |
| `think group rename <group> <新名稱>` | 改 group 名稱 |
| `think group delete <group>` | 刪除 group（裡面的 space 變成未分組，不會被刪） |
| `think read <space> [--full]` | 讀整個 space |
| `think search <關鍵字> [--kind <種類,…>] [--limit <1–100>]` | 全域搜尋（和網站同一個搜尋）；`--kind` 只留 `space`、`card`、`article`、`book`、`highlight` 其中幾種（逗號分開），`--limit` 是每一種最多幾筆（預設 30）。輸出見下方「`think search` 的輸出」 |
| `think add sticky <space> --text … --x … --y …` | 新增便利貼（`--color` 是底色；矩形／圓形框卡與純文字 2026-11-18 拿掉了，沒有 `--shape`） |
| `think add frame <space> --name … --x … --y … --width … --height …` | 新增框 |
| `think add image <space> --file diagram.svg --title … --x … --y …` | 上傳並新增圖片 |
| `think add embed <space> --url <網址> [--title …] --x … --y …` | 嵌入網頁或 YouTube 影片 |
| `think add arrow <space> --from <id> --to <id>` | 新增綁定兩端的箭頭 |
| `think update <space> <id> [--text\|--file] [--label <字>] [--x --y --width --height] [--color] [--title] [--name] [--frame <id>\|--no-frame]` | 修改（`--text` 改便利貼與獨立文字，`--label` 改矩形、菱形、橢圓、箭頭上的字，空字串拿掉；移動、改大小時圖形裡的字跟著走） |
| `think delete <space> <id>...` | 刪除元素（連在上面的箭頭一起刪） |
| `think apply <space> <檔案.json\|->` | 多個操作一次寫入 |
| `think file upload <圖檔> [--title <說明>]` | 上傳圖片（SVG、PNG、JPEG、WebP、GIF），印出 `{ id, width, height, markdown }`：`markdown`（`![說明](/api/files/<id>/display)`）寫進文章就是圖片，`id` 給 `apply` 的 `{"type":"image","image":<id>,…}` 放上白板 |
| `think page upload <HTML 檔> [--title <名稱>]` | 上傳互動頁（skill 畫的、自己包好的 HTML：裡面的 script 照跑，但在 sandbox 裡、不能連外，見 `skills/think-space-figures`），印出 `{ id, title, bytes, existing, markdown }`：`markdown`（`![名稱](/api/pages/<id>)`）寫進文章是一個框，`id` 給 `apply` 的 `{"type":"page","page":<id>,…}` 放上白板。最多 5 MB；同一個檔案只存一份 |
| `think library [--query <字>]` | 列出素材庫（白板的 Excalidraw 素材庫）：每個素材的 `id`、`name`（很多沒有）、`width`、`height`、`shapes`（各種圖形幾個）、`texts`（裡面的字）、`placeable`（有圖片或卡片的不能放，`reason` 說原因）。用 `think apply` 的 `"type": "library"` 放上白板 |
| `think books` | 列出書庫：每本書的 `id`、書名、作者、類型、閱讀進度；有電子書檔的帶 `ebook`（`id`、`format`、`readTo`） |
| `think book read <書> [--from <頁或章>] [--at <字>] [--max <字數>] [--find <字>]` | 讀有電子書檔的書（書的 `id`、`ebook.id` 或完整書名）：PDF 一頁一頁（`unit: "page"`）、EPUB 一章一章（`unit: "chapter"`，帶章名）；印出 `total`、目錄 `toc`、`parts`（`n`、`text`）與 `next`（下次的 `--from`、`--at`，`null` 是讀完了），一次最多 `--max` 個字（預設 20000、最多 60000）。`--find` 在整本書裡找字（空白不算），印出 `matches`（第幾頁或第幾章與前後的字）。紙本書、掃描的 PDF 讀不到 |
| `think highlights [--book <書> \| --article <文章 id>]` | 列出畫線：引文、顏色、`source`（出處）、`where`（p.12、章名）、`inSpaces`、`url` 與提及它的寫法 `mention`（`[[畫線 id\|短的引文]]`）；不給是最近的 50 條 |
| `think highlight add (--book <書> \| --article <文章 id> \| --source <出處>) "<引文>" [--color …] [--near <頁或章>]` | 畫線（新增的，直接建立）：引文照 `think book read`／`think article read` 讀到的原文（空白不算），伺服器在原文裡找到它，畫在書或文章的那個位置（閱讀器裡看得到，之後只有顏色能改）；找不到、跨了兩章（EPUB）、收件匣的文章都拒絕（exit 1，JSON 帶 `error`）。同一段字出現好幾次用 `--near`。紙本書用 `--source` 手打出處 |
| `think highlight place <畫線 id> --space <space> [--x --y]` | 把畫線卡放上自由白板（不給位置就放在現有元素的右邊；一條畫線在一個白板只放一張，心智圖等改用提及）；改既有的白板，預設是提議，`--yes` 直接寫入 |
| `think card place <卡片 id> --space <space>` | 把既有的卡片也放進另一個 space（見下方「共用卡片」），放在現有元素的右邊、和最上面對齊 |
| `think card unshare <元素 id>` | 解除共用：這個 space 的這張卡變回自己的（文字不變，之後各改各的） |
| `think folders` | 列出閱讀區的資料夾（路徑、上層、文章數） |
| `think folder create <名稱> [--parent <資料夾>]` | 建立資料夾 |
| `think folder rename <資料夾> <新名稱>` | 改資料夾名稱 |
| `think folder move <資料夾> <上層資料夾>` / `--root` | 移動資料夾／移到最上層 |
| `think folder delete <資料夾>` | 刪除資料夾（要先清空） |
| `think articles [--folder <資料夾>\|--unfiled]` | 列出文章與筆記（不含內文） |
| `think article read <文章>` | 讀一篇：標題、資料夾、markdown 全文、`version`、提及；收件匣裡抓了全文的也讀得到（`inbox: true`，只能讀） |
| `think article create <標題> [--folder …] [--text\|--file\|--stdin] [--html]` | 新增筆記；`--html` 是 HTML 文章（內文是一整頁 HTML，可以有 `<style>`；不給標題就用 HTML 的 `<title>` 或第一個 `<h1>`）：伺服器先拿掉會執行的東西（script、事件屬性、iframe、表單、外部字型與樣式表、`javascript:` 連結），閱讀區用不能執行 script 的框顯示；只能看（不能翻譯、畫線），換內容用 `think article update --base … --file 新的.html` |
| `think article save <網址> [--folder …]` | 存網頁文章：伺服器抓網頁、擷取正文轉 markdown；同一個網址只存一次（再存會回 `existing: true` 和舊的那篇）。**不給 `--folder` 放進收件匣**（「存網址」，`inbox: true`，30 天內沒放到文件就刪掉）；給了放進文件的那個資料夾（已在收件匣的同一個網址也放過去） |
| `think article update <文章> [--base <version>] [--title] [--text\|--file\|--stdin] [--folder …\|--unfiled] [--source <網址>\|--no-source] [--audio <網址>\|--no-audio] [--published <YYYY-MM-DD>\|--no-published] [--summary <摘要>\|--no-summary]` | 修改；改標題或內文要帶 `--base`（讀到的 version），別人在那之後改過就不寫（exit code 3）。`--source` 補上來源網址（從別處搬來的文章；去掉 `#`，別篇已經用了這個網址就不寫），`--no-source` 拿掉，都不用 `--base`、不改 version。`--audio` 設定 podcast 音檔（閱讀頁有播放器，`## Transcript` 下的粗體時間可以點），不用 `--base`、不改 version。`--published`、`--summary` 是部落格上的發佈日期與摘要，也不用 `--base`、不改 version |
| `think article delete <文章>` | 刪除文章（軟刪除） |
| `think article translate <文章>` | **只翻收件匣裡的文章**（文件裡的回 `not_in_inbox`）：用網站「設定 › AI」翻譯選的模型把文章翻成繁體中文（AI key 從環境變數 `THINK_ANTHROPIC_KEY`／`THINK_OPENAI_KEY` 讀，見上面「AI key」），**譯文取代原文**（標題與內文，version 加一，原文不保留），等翻完印出文章；翻譯時文章被改過就失敗、不改文章；失敗時 JSON 的 `error` 是 `no_api_key`、`rate_limited`、`invalid_key`、`refused` 或 `error` |
| `think article translation set <文章> --base <version> [--title <中文標題>] [--text\|--file\|--stdin] [--force]` | 上傳在別處（本機模型）翻好的譯文，取代文章的原文（version 加一）；`--base` 不是目前的 version 就是衝突（exit code 3）；少了原文的提及 `[[…]]` 會被拒絕（`mentions_changed`），加 `--force` 才硬傳。翻譯規則見 `skills/think-space-translate` |
| `think feeds` | 列出 RSS 訂閱：`unread`（收件匣裡等著的篇數）、`fetchedAt`、`lastError` |
| `think feed add <網址>` | 訂閱；網站或 feed 的網址都可以（網站會自動找它的 RSS／Atom）。訂過的回 `existing: true` |
| `think feed rename <訂閱> <新名稱>` | 改訂閱名稱（訂閱可以用 id、網址或名稱指定） |
| `think feed remove <訂閱>` | 取消訂閱；收件匣裡它的條目一起拿掉，已存的文章不受影響 |
| `think feed refresh [<訂閱>]` | 立刻抓新文章（伺服器本來每 30 分鐘抓一次） |
| `think feed import <檔案.opml>` | 從 OPML 匯入訂閱，每一筆回 `added`、`existing` 或 `failed` |
| `think inbox [--feed <訂閱>]` | 列出收件匣（30 天內、還沒放到文件也沒略過的）：訂閱帶來的條目（`origin: "feed"`）與送進來的文章（`origin: "saved"`，`feed` 是「存網址」或 `--source` 的名稱）；抓了全文的有 `article`（`translated`）、`daysLeft` 是還剩幾天 |
| `think inbox add [<標題>] [--text\|--file\|--stdin] [--html] [--source <名稱>] [--key <key>] [--url <來源網址>]` | 把任何格式的內容送進收件匣（markdown，或 `--html` 的一整頁 HTML，伺服器先清掉會執行的東西），列在 `--source` 的名稱下（最多 60 字，不給是「存網址」）；同一個 `--key` 還在收件匣就整篇取代（`replaced: true`），已經放到文件的另外新增一篇 |
| `think inbox save <id> [--folder …]` | 抓條目的全文（和 `article save` 一樣抓原文；podcast 的集數存節目說明、音檔網址與 feed 附的逐字稿），留在收件匣；給 `--folder` 就同時放到文件 |
| `think inbox keep <id> [--folder …]` | 放到文件（資料夾，不給是未分類）：之後才能編輯、提及、畫線，不會被 30 天刪掉；只有摘要的先抓全文 |
| `think inbox skip (<id> \| --feed <訂閱>)` | 略過條目，或 `--feed` 略過一個訂閱在收件匣裡的全部；抓過的全文、譯文與送進來的內容一小時後刪除 |
| `think inbox unskip <id>` | 把略過一小時內的放回收件匣，和略過前一樣 |

`<space>`、`<group>` 可以是 id 或完整名稱；`<資料夾>` 可以是 id、路徑（`讀書/心理學`）或唯一的名稱；`<文章>` 可以是 id 或唯一的標題。每個指令都有 `--help`。

## `think read` 的輸出

```json
{
  "space": { "id": "…", "name": "快思慢想" },
  "url": "https://think.example.com/s/…",
  "revision": 42,
  "bounds": { "x": 0, "y": 0, "width": 1500, "height": 900 },
  "elements": [
    { "kind": "frame", "id": "…", "x": 0, "y": 0, "width": 1000, "height": 600, "frameId": null, "text": "第一部" },
    { "kind": "sticky", "id": "…", "x": 40, "y": 80, "width": 200, "height": 200, "frameId": "…", "text": "系統一", "color": "#fff3a3", "mentions": [] },
    { "kind": "sticky", "id": "…", "x": 740, "y": 80, "width": 200, "height": 200, "frameId": null, "text": "共用的想法", "color": "#caffbf", "mentions": [],
      "shared": { "cardId": "…", "alsoIn": [{ "spaceId": "…", "space": "原子習慣", "id": "…" }] } },
    { "kind": "image", "id": "…", "x": 1100, "y": 0, "width": 400, "height": 200, "frameId": null, "title": "流程圖", "fileId": "…" },
    { "kind": "embed", "id": "…", "x": 0, "y": 1000, "width": 480, "height": 320, "frameId": null, "title": "作者訪談", "url": "https://youtu.be/…" },
    { "kind": "quote", "id": "…", "x": 600, "y": 1000, "width": 280, "height": 112, "frameId": null, "text": "系統一運作快速…\n\n— [[…|快思慢想 p.12]]", "color": "yellow", "mentions": ["…"],
      "highlight": { "id": "…", "alsoIn": [{ "spaceId": "…", "space": "讀書會", "id": "…" }] } },
    { "kind": "board", "id": "…", "x": 1000, "y": 1000, "width": 220, "height": 180, "frameId": null, "space": "…" },
    { "kind": "reading", "id": "…", "x": 1300, "y": 1000, "width": 260, "height": 180, "frameId": null, "article": "…" },
    { "kind": "arrow", "id": "…", "x": 248, "y": 180, "width": 44, "height": 0, "frameId": null, "from": "…", "to": "…" },
    { "kind": "shape", "id": "…", "x": 0, "y": 700, "width": 120, "height": 60, "frameId": null, "shapeType": "rectangle", "label": "開始", "stroke": "black", "fill": "blue", "group": "…" },
    { "kind": "shape", "id": "…", "x": 0, "y": 800, "width": 200, "height": 50, "frameId": null, "shapeType": "line", "points": [[0, 800], [200, 850]], "stroke": "gray" }
  ]
}
```

- 文字預設只給前 200 字，被截斷的元素有 `"truncated": true`，要全文加 `--full`。
- 有 `shared` 的是共用卡片：`alsoIn` 列出同一張卡在其他 space 的副本（各有自己的元素 id）。
- `quote` 是畫線卡：在閱讀器裡畫的線（或在 space 裡手動打的引文）放進 space 的樣子，文字是引文，有出處時最後一段是「— 出處」（書或文章的出處是提及那段畫線）。`highlight.id` 是畫線的 id，`alsoIn` 是它在其他 space 的卡。畫線卡的文字、顏色只能在網站上改（改了每個 space 的那張一起變）；`think update` 只能移動、改大小、放進框，`think delete` 只拿掉這個 space 的這張，`think card place`、`think card unshare` 不接受畫線卡。畫線用 `think highlight add` 建立、`think highlight place`（或 `apply` 的 `{"op":"add","type":"highlight","highlight":<畫線 id>,"x":…,"y":…}`）放上白板；改、刪畫線只在網站的卡片頁。
- `board` 是白板卡：把另一個白板（`space` 是它的 id）放進這個白板，畫面上是那個白板的封面與名稱。名稱、封面跟著那個白板變，卡片本身只記 id。`think update` 只能移動、改大小、放進框，`think delete` 拿掉它；網站上用搜尋結果白板那一列的「加到這個白板」放。
- `reading` 是文章卡：把閱讀區的一篇文章（`article` 是它的 id）放進白板，畫面上是文章的標題、資料夾與摘要（沒有摘要就是開頭幾行）。標題與內容跟著那篇文章變，卡片本身只記 id。`think update` 只能移動、改大小、放進框，`think delete` 拿掉它；網站上用搜尋結果文章那一列的「加到這個白板」放。
- `shape` 是 Excalidraw 原生的圖形（`shapeType`：`rectangle`、`ellipse`、`diamond`、`line`、`freedraw`、`text`…；文字有 `text`）。圖形裡的字是它的 `label`（不另外列成一個元素），線有 `points`（白板座標），都有 `stroke`、`fill`（顏色名稱，認不得的給色碼；透明不給）。有 `group` 的是群組（最外層的群組 id）：從素材庫放上來的一個素材是一個群組。
- `arrow` 也有 `label`、`stroke`；不接任何東西的箭頭（`from`、`to` 是 `null`）有 `points` 與 `arrowhead`（`end`、`both`）。
- 寫入指令的輸出：`{ "ids": [...], "revision": n, "url": "…" }`。`ids` 是新增或指定的元素；`apply` 與 `delete` 另有 `written`，列出這次寫入的所有元素，例如箭頭兩端被更新的卡片。

## `think search` 的輸出

```json
{
  "query": "錨定效應",
  "spaces": [{ "id": "…", "name": "錨定效應" }],
  "elements": [
    { "element": { "status": "ok", "id": "…", "spaceId": "…", "spaceName": "快思慢想", "kind": "sticky", "label": "錨定效應：第一個數字會左右判斷" },
      "snippet": { "text": "錨定效應：第一個數字會左右判斷", "highlights": [[0, 4]] },
      "relations": { "mentions": [], "mentionedBy": [{ "status": "ok", "id": "…", "spaceId": "…", "spaceName": "快思慢想", "kind": "sticky", "label": "見 錨定效應" }], "arrows": [] } }
  ],
  "articles": [
    { "article": { "status": "ok", "id": "…", "kind": "article", "label": "錨定效應筆記", "folderPath": "讀書/心理學" },
      "snippet": { "text": "…先看到的數字會影響估計，這就是錨定效應。", "highlights": [[18, 22]] } }
  ],
  "books": [{ "book": { "status": "ok", "id": "…", "kind": "book", "bookId": "…", "format": "epub", "label": "快思慢想" }, "author": "Daniel Kahneman" }],
  "highlights": [
    { "highlight": { "status": "ok", "id": "…", "kind": "highlight", "label": "快思慢想 p.12", "color": "yellow", "quote": "人們會被先看到的數字錨定…",
        "doc": { "kind": "book", "id": "…", "format": "epub", "at": true }, "placements": [{ "spaceId": "…", "spaceName": "快思慢想", "id": "…" }] },
      "snippet": { "text": "人們會被先看到的數字錨定…", "highlights": [] } }
  ]
}
```

- 比對方式：關鍵字用空白分開，**每個詞都要出現**（不分大小寫、全半形、繁簡）；沒有同義詞或語意搜尋，找不到時換個說法（同義詞、英文、更短的詞）再搜。有 3 個字以上的詞時依相關程度排序，全部是 1、2 個字的詞時依最近修改排。
- `elements` 是 space 裡的卡片（便利貼、嵌入；Excalidraw 自己的文字只有箭頭上的標籤），一張共用卡只列一次（`element.placements` 是它所在的 space 與各自的元素 id）。`relations` 是它提到的、提到它的、箭頭連著的卡片。畫線卡不在這裡，它的畫線在 `highlights`。
- `snippet.text` 只是比對到的那一段（前後約 80 字），全文要另外讀：卡片用 `think read <spaceId> --full` 找那個 id，文章用 `think article read <id>`。
- `spaces` 只比對 space 名稱、`books` 只比對書名與作者（不搜書的內文）。`--limit` 不限制 `spaces`。

## `think apply`

在白板上畫東西時，優先用 Excalidraw 的原生元件（`shape`、`text`、`line`、`arrow`）與素材庫的素材（`library`，先 `think library` 找）；`sticky` 等卡片只在那個概念非常重要時才用（核心想法、要被搜尋到或被提及的重點）。給 AI 的 skill 與 connector 的說明也這樣寫。

JSON 陣列，依序執行，最後一次寫入。`ref` 是自己取的暫時名稱，後面的 `frame`、`from`、`to`、`id` 可以用 ref 或既有元素的 id：

```json
[
  { "op": "add", "type": "frame", "ref": "f1", "name": "第一章", "x": 0, "y": 0, "width": 900, "height": 600 },
  { "op": "add", "type": "sticky", "ref": "a", "text": "錨定效應", "x": 40, "y": 80, "frame": "f1" },
  { "op": "add", "type": "sticky", "ref": "b", "file": "ch1.txt", "x": 300, "y": 80, "frame": "f1" },
  { "op": "add", "type": "image", "file": "diagram.svg", "title": "示意圖", "x": 1000, "y": 0 },
  { "op": "add", "type": "embed", "url": "https://youtu.be/…", "title": "作者訪談", "x": 1000, "y": 400 },
  { "op": "add", "type": "image", "image": "<think file upload 給的 id>", "x": 1000, "y": 900, "width": 400, "height": 300 },
  { "op": "add", "type": "page", "file": "chart.html", "coverFile": "chart.png", "x": 1500, "y": 0 },
  { "op": "add", "type": "library", "ref": "db", "item": "資料庫", "x": 400, "y": 300, "frame": "f1" },
  { "op": "add", "type": "shape", "ref": "s", "shape": "rectangle", "x": 0, "y": 700, "width": 160, "height": 100, "label": "開始", "stroke": "blue", "fill": "yellow" },
  { "op": "add", "type": "text", "text": "注意", "x": 200, "y": 700, "fontSize": 28, "color": "red" },
  { "op": "add", "type": "line", "points": [[0, 850], [200, 900], [400, 850]], "arrowhead": "end" },
  { "op": "add", "type": "draw", "points": [[0, 950], [10, 960], [25, 952]], "stroke": "purple" },
  { "op": "add", "type": "arrow", "from": "a", "to": "b", "label": "導致", "stroke": "red" },
  { "op": "add", "type": "arrow", "from": "b", "to": "db" },
  { "op": "update", "id": "<既有 id>", "x": 40, "y": 700, "frame": null },
  { "op": "delete", "id": "<既有 id>" }
]
```

- `shape`：Excalidraw 的矩形、菱形、橢圓（`shape` 是 `rectangle`、`diamond`、`ellipse`，預設 160×100），`label` 是置中綁在裡面的字（和畫布上雙擊圖形打字一樣，放不下時圖形長高）。`text`：獨立文字（`fontSize` 預設 20；不進搜尋，要搜得到用便利貼）。`line`：不接任何東西的直線或折線，`points` 是白板座標（至少 2 點、最多 1000 點），`arrowhead` 是 `none`（預設）、`end`、`both`。`draw`：手繪線。都可以放進 `frame`。
- 顏色用名稱：`stroke`／`color` 是 `black`（預設）、`gray`、`red`、`orange`、`green`、`blue`、`purple`；`fill` 是 `yellow`、`orange`、`green`、`blue`、`pink`、`white`、`gray`，沒給是透明。
- `arrow` 的兩端可以是卡片、圖形、獨立文字、圖片（不能是框、線、箭頭），可以有 `label`（箭頭上的字，搜得到）與 `stroke`。
- `image` 給 `file`（本機圖檔，上傳後放上去）或 `image`（`think file upload` 給的 id，要給 `width`、`height`）。
- `page`（互動頁卡）給 `file`（本機的 HTML，上傳後放上去）或 `page`（`think page upload` 給的 id）；`title` 預設是互動頁的名稱，`coverFile`（本機圖檔）或 `cover`（圖片的 id）是開始之前顯示的封面；預設 640×420。白板上按「開始」才載入；不能共用、不能打字，`update` 可以改 `title`。

## 文章裡的圖片

- `think article create|update --file notes.md`：markdown 裡指到本機圖檔的 `![說明](pics/a.png)`（SVG、PNG、JPEG、WebP、GIF；相對路徑以 markdown 檔的資料夾為準，`--text`、`--stdin` 以目前目錄為準，絕對路徑也行）先上傳，換成 `/api/files/<id>/display` 再存。網址（`http(s)://`、`/api/…`）與程式碼區塊裡的不動。有一張讀不到，整個指令失敗、什麼都不寫。HTML 文章（`--html`）不處理。
- 互動頁：指到本機 `.html` 的 `![名稱](./chart.html)` 一樣先上傳（`think page upload`），換成 `/api/pages/<id>`，文章裡畫成寬 100%、高 480px 的框（script 在 sandbox 裡跑、不能連外）。
- 只想上傳：`think file upload <圖檔>`，把印出的 `markdown` 貼進內文。
- 圖片只有擁有者拿得到，訪客拿到的和不存在的檔案一樣。

## 共用卡片

同一張卡可以出現在好幾個 space：在任何一個 space 改它的文字或外觀，其他 space 裡的也跟著變。網站上是在 space 裡全域搜尋，按卡片結果的「加到這個 space」；CLI 是 `think card place <卡片 id> --space <space>`。

- 可以共用的：便利貼。嵌入（2026-12-10 起）、圖片、框、箭頭和 Excalidraw 自己畫的圖形不行。
- 共用的是文字與外觀（顏色、字級、對齊、嵌入的網址與標題）；位置、大小、旋轉、前後順序、所在的框是每個 space 自己的。
- 每個 space 裡的副本有自己的元素 id。`think update` 改任何一個副本，其他副本一起改（同樣有衝突檢查）；開著其他 space 的瀏覽器會自動更新那張卡，不用重新整理。
- `think delete` 只刪這個 space 的副本，其他 space 的還在；最後一個也刪掉，卡片才真的沒了。
- `think card unshare <元素 id>` 讓這個 space 的副本變回自己的；另一邊只剩一個副本時，那個也變回一般的卡。
- 提及任何一個副本的 id 都是同一張卡。`think search` 一張共用卡只列一次，`element.placements` 是它所在的 space 與各自的元素 id。

## 先提議，同意才寫入

2026-12-02 起，CLI 改**現有的**文章（`think article update` 的標題與內文）與白板（`think apply`、`think add`、`think update` 等加、改元素的指令）預設不直接寫，而是提出一份提議，等擁有者在網站上按「套用」：

- 輸出的 JSON 最前面多 `"proposed": { "places": N, "url": "…" }`，stderr 寫「還沒有寫入：已提出 N 處修改的提議，到 <網址> …」，exit code 是 0。把網址給使用者。
- 之後的 `think read`、`think article read` 讀到的是含提議的內容（`"proposed": true`），所以可以接著做；再寫一次是接著改同一份提議。
- 那裡有別人的提議在等（網站的 AI 生成、connector）時是 `proposal_waiting`，有 AI 生成在跑是 `ai_busy`，都什麼都不寫。
- 多出來的參數、不認得的選項一律拒絕，什麼都不做（例如忘了加引號的 `think space create 讀書 筆記`）；名稱本身以 `--` 開頭時，前面加一個 `--`（`think space create -- --名稱`）。
- 要直接寫入：加 `--yes`（放在指令的哪裡都行），或設環境變數 `THINK_YES=1`（給排程的腳本）。
- 新的東西照舊直接做，不用 `--yes`：`think space create`、`think article create`、`think article save`、`think inbox add`、`think file upload`、`think page upload`。HTML 文章的內文、`think article translation set`、`think card place|unshare`、刪除也照舊直接做。

## 衝突

每次寫入都會帶上「讀到的版本」。讀取之後如果有人（瀏覽器裡的使用者、或另一個 AI）改了同一個元素，那些元素不會被寫入，`think` 會：
- 以 exit code 3 結束
- 輸出 `{ "error": "conflict", "conflicts": [...] }`

這時重新 `think read`，根據最新內容再改。

開著那個 space 的瀏覽器會出現「這個 space 有新的變更，重新整理以查看」。

## 內容

- 提及：`[[元素 id|顯示文字]]`，可跨 space。在筆記（文章）的 markdown 表格裡要自己寫成 `[[元素 id\|顯示文字]]`（變色是 `{{red\|…}}`），CLI 不會轉換。
- 提及整個 space：把元素 id 換成 space id（`think spaces` 可查），例如 `[[<space id>|原子習慣]]`。點擊會打開那個 space；畫布上顯示為 space 名稱（虛線底線）。
- 文字部分變色（便利貼與筆記）：`{{red|股票市場}}表現不佳`。顏色只有 `red`、`orange`、`yellow`、`green`、`teal`、`blue`、`indigo`、`purple`、`pink`、`brown`、`gray`，其他名稱不算標記、照原樣顯示。一個標記不能跨行、不能巢狀。搜尋會忽略標記。
- 文字底色（便利貼與筆記）：`=={yellow}重點==`。顏色只有 `yellow`、`green`、`blue`、`pink`、`purple`、`gray`；可以和字色一起用：`=={yellow}{{red|重點}}==`。一個標記不能跨行，搜尋會忽略標記。
- 文字卡（markdown 卡）2026-11-01 拿掉了：沒有新增文字卡的指令，`apply` 的 `"type": "card"` 會回錯誤。長的 markdown 用 `think article create` 存成筆記。
- 圖片：SVG、PNG、JPEG、WebP、GIF。SVG 會轉成點陣圖，文字用 `sans-serif`，伺服器有中英文字型。
- 嵌入：只接受 `http://`、`https://` 網址。YouTube 影片網址（watch、youtu.be、shorts、embed、live，可帶 `t=`）顯示成影片縮圖，按播放才載入；其他網址顯示成連結卡，可在畫布上展開。標題用 `--title` 設定或修改，可被搜尋、提及。
