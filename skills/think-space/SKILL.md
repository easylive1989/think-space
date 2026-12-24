---
name: think-space
description: Read and edit the user's Think Space with the `think` CLI — whiteboards (spaces with stickies, frames, images, embeds, arrows) and the reading area (a folder tree of articles and notes, plus RSS subscriptions and an inbox). Use whenever the user mentions Think Space, a space, 白板, 便利貼, 閱讀區、文章、筆記、資料夾、RSS 訂閱、收件匣、書庫、讀電子書、畫線, 讀書筆記、研究或分析某個主題的筆記放到某個 space, or asks to put something onto a board or into a note, or the same card into several spaces (共用卡片).
---

# Think Space（`think` 指令）

Think Space 是使用者用來分析、理解任何內容的白板：一個主題是一個 space（一本書、一門課、一個研究題目都可以），裡面有便利貼、圖片、嵌入的網頁或 YouTube 影片、框（frame）與箭頭。`think` 讓你讀寫線上的 space。所有輸出都是 JSON；錯誤說明寫在 stderr，exit code 非 0。

## 開始前

1. `think whoami` 確認可以用。失敗時請使用者自己執行 `think login --url <他的 Think Space 網址> --token-stdin`（token 在網站的「帳號」頁「API token」新增；貼上 token 後按 Enter，再按 Ctrl-D）。不要在對話裡要求或複述 token。
2. 不確定參數時，看 `think <指令> --help`（每個指令都有範例）。

## 一定要先讀

改任何 space 之前先 `think read <space>`（文字太長被截斷時加 `--full`），掌握以下資訊：
- `bounds`：現有內容的範圍（x、y、width、height）。新東西放在它的右邊或下方，至少留 40 的間距。
- 每個元素的 `kind`、`x`、`y`、`width`、`height`、`frameId`、`text`、`mentions`、箭頭的 `from` / `to`。
- 有 `shared` 的元素是**共用卡片**：同一張卡也在 `alsoIn` 列出的 space 裡。改它的文字或外觀，那些 space 裡的也會一起變；移動、改大小只影響這個 space。使用者只想改這一個 space 的話，先 `think card unshare <元素 id>`。
- `kind: "board"` 是**白板卡**：把另一個白板（`space` 是它的 id）放進這個白板，畫面上是那個白板的封面與名稱。只能移動、改大小、放進框、刪除；要放新的請使用者在網站上用搜尋的「加到這個白板」。
- `<space>` 可以用 id 或完整名稱；名稱重複時改用 id（`think spaces` 列出全部）。
- 首頁上的分區叫 group：`think groups` 列出，`think space group <space> <group>` 放進去（`--none` 移出），`think group create|rename|delete` 管理。刪除 group 前先問使用者。

## 擺放規則

- 座標是畫布座標，`x`、`y` 是左上角。預設尺寸：便利貼 200×200。沒有文字卡（已拿掉）；長的 markdown 存成閱讀區的筆記。
- 不要和既有元素重疊，元素之間留 40 左右的間距。
- 放進框：元素的方框要完全在框裡，並指定 `--frame <框 id>`（`think apply` 用 `"frame"`）。框的上方留 40 給框名。
- 便利貼顏色：`#fff3a3`（黃，預設）、`#ffd6a5`（橘）、`#caffbf`（綠）、`#a0c4ff`（藍）、`#ffc6ff`（粉）。

## 寫入

- **先用 Excalidraw 元件，卡片留給重要的概念**：在白板上畫東西時，優先用 Excalidraw 的原生元件（矩形、菱形、橢圓與裡面的字、獨立文字、線、箭頭）與素材庫的元件（先 `think library` 看有沒有合適的，例如人物、伺服器、資料庫）。卡片（便利貼）只在那個概念**非常重要**時才用，例如整張圖的核心想法、要被搜尋到或被別處提及的重點；不要整張圖都是便利貼。
- 一次改很多東西用 `think apply <space> plan.json`（或 `-` 從 stdin 讀），整批在同一次寫入。格式見 `think apply --help`。
- 單一改動：`think add sticky|frame|image|embed|arrow`、`think update`、`think delete`。
- Excalidraw 的原生元件（白板上畫東西的首選；只有獨立文字與圖形裡的字不進搜尋，非常重要、要被搜尋到的想法才用便利貼）：`think apply` 的 `{"op":"add","type":"shape","shape":"rectangle|diamond|ellipse","x":…,"y":…,"width":…,"height":…,"label":"…","stroke":"blue","fill":"yellow"}`（`label` 是圖形裡置中的字）、`{"type":"text","text":"…","x":…,"y":…,"fontSize":20,"color":"red"}`、`{"type":"line","points":[[x,y],…],"arrowhead":"none|end|both"}`、`{"type":"draw","points":[[x,y],…]}`；箭頭 `{"type":"arrow","from":…,"to":…,"label":"…","stroke":"…"}` 可以接圖形與文字。顏色只用名稱：`stroke`／`color` 是 black、gray、red、orange、green、blue、purple，`fill` 是 yellow、orange、green、blue、pink、white、gray（沒給透明）。`think update <space> <id> --label <字>` 改圖形裡的字。`think read` 的圖形有 `label`、`stroke`、`fill`，線有 `points`。
- 素材庫（使用者在白板上收集的 Excalidraw 素材，例如人物、伺服器、資料庫的圖示）：`think library [--query <字>]` 列出（很多素材沒有名稱，看 `texts`、`shapes`、大小挑），`think apply` 用 `{"op":"add","type":"library","ref":"db","item":"<id 或完整名稱>","x":…,"y":…}` 放上去：照原本的大小、整組一起選取，`x`、`y` 是左上角；箭頭的 `from`／`to` 用它的 ref 時接在它最大的形狀上（只有線條的素材接不了）。`placeable: false` 的（有圖片或卡片）只能請使用者在網站上放。
- 提及其他元素（可跨 space）：在文字裡寫 `[[元素 id|顯示文字]]`。筆記（文章）的 markdown 表格裡要自己寫成 `[[元素 id\|顯示文字]]`、`{{red\|…}}`，CLI 不會轉換。
- 提及space：把元素 id 換成 space id（從 `think spaces` 取得），例如 `[[<space id>|主題名稱]]`。
- 讓部分文字變色（便利貼、筆記）：`{{red|重點}}`，顏色用 `red`、`orange`、`yellow`、`green`、`blue`、`indigo`、`purple`（紅橙黃綠藍靛紫）。不跨行、不巢狀。只用在真正需要強調的少數字詞。
- 引言（只有筆記）可以有顏色：引言第一行只寫 `[!NOTE]`（藍）、`[!TIP]`（綠）、`[!IMPORTANT]`（紫）、`[!WARNING]`（黃）、`[!CAUTION]`（紅），例如 `> [!TIP]` 換行 `> 內容`；沒有就是灰色。
- 卡片只有便利貼一種（矩形／圓形框卡與純文字 2026-11-18 拿掉了，沒有 `--shape`）：概念圖裡的節點一般用原生圖形加 `label`，只有非常重要的概念才用便利貼，用 `--color` 分顏色（`#fff3a3`、`#ffd6a5`、`#caffbf`、`#a0c4ff`、`#ffc6ff`、`#ffffff`）；文字一樣可以變色。
- 同一張卡放進另一個 space（使用者要「同一張」、兩邊一起改時）：`think card place <卡片 id> --space <space>`，只能共用便利貼（嵌入在每個白板各自一份）；卡片放在那個 space 現有元素的右邊，需要時再 `think update` 移動。只是想要一張內容一樣、各改各的卡，就用 `think add sticky` 等新增。
- 新 space 用 `think space create <名稱>`。所有東西都只有擁有者看得到，沒有公開。

## 閱讀區（文章與筆記）

白板之外還有「閱讀區」：一棵像 Obsidian 的資料夾樹，裡面是文章（存下來的網頁）和筆記（沒有來源網址的文章），內文是 markdown。只有擁有者看得到。

- 列出：`think folders`（每個資料夾的 `path`，例如 `讀書/心理學`）、`think articles [--folder <資料夾> | --unfiled]`。
- 讀：`think article read <文章>`，輸出有 `article.body`（全文）與 `article.version`。
- 新增筆記：`think article create <標題> [--folder <資料夾>] --file notes.md`（或 `--text`、`--stdin`）。
- 筆記裡的圖片：markdown 寫 `![說明](pics/chart.png)` 指到本機圖檔（相對於 markdown 檔），`article create`／`update` 會先上傳再換成網站的網址；有一張讀不到就整個不寫。也可以先 `think file upload <圖檔>`，把印出的 `markdown` 貼進內文；`id` 給 `apply` 的 `{"type":"image","image":<id>,"width":…,"height":…}` 放上白板。
- 存網頁文章：`think article save <網址> [--folder <資料夾>]`。伺服器會抓網頁、只留正文轉成 markdown；同一個網址存過就回 `existing: true` 和舊的那篇，不會重複。**不給 `--folder` 會放進收件匣**（`inbox: true`，30 天內沒放到文件就刪掉）；使用者要留著的、你整理好的，帶 `--folder`。抓不到（網站擋、逾時、不是網頁、找不到正文）會說明原因，這時可以改用 `article create` 自己貼內容。
- 修改：先 `think article read`，再 `think article update <文章> --base <讀到的 version> --file new.md`（`--title` 改標題、`--folder` 或 `--unfiled` 搬移）。內文是整篇取代。`think article update <文章> --audio <音檔網址>` 設定 podcast 音檔，閱讀頁會有播放器（不用 `--base`；`--no-audio` 拿掉）。`--source <網址>` 補上從別處搬來的文章的原網址（`--no-source` 拿掉；別篇已經用了同一個網址會被拒絕）。
- 資料夾：`think folder create <名稱> [--parent <資料夾>]`、`think folder rename`、`think folder move <資料夾> <上層> | --root`、`think folder delete`（要先清空）。
- `<資料夾>` 可以是 id、路徑或唯一的名稱；`<文章>` 可以是 id 或唯一的標題。
- 筆記裡可以提及 space、卡片或其他文章：`[[id|顯示文字]]`（文章 id 從 `think articles` 取得）。卡片裡也可以提及文章。
- `think search` 也會找到文章（結果的 `articles`）；`--kind article` 只找文章。要找資料、順著提及往下讀，看 `think-space-research` skill。
- 收件匣是唯一的待辦區（30 天內沒放到文件就刪掉，翻譯過的也一樣）：RSS 訂閱帶來的、存的網址、送進來的內容。`think inbox` 看收件匣（標題、摘要、網址；抓了全文的有 `article`，`think article read` 讀得到但不能改），`think inbox save <id>` 抓全文（留在收件匣），`think inbox keep <id> [--folder <資料夾>]` 放到文件（之後才能編輯、提及、畫線），`think inbox skip <id>` 略過（`--feed <訂閱>` 略過那個訂閱的全部，先問使用者）。`think inbox add [<標題>] --file x.md [--html] [--source <名稱>] [--key <key>]` 把任何格式的內容送進收件匣（列在 `--source` 下；同一個 `--key` 還在收件匣就取代它）。翻譯只在收件匣：`think article translate <收件匣文章>`。使用者要你「整理收件匣」時，先列出來讓使用者挑，或依使用者給的標準挑，不要全部放到文件；取消訂閱（`think feed remove`）前先確認。

## 書庫與畫線

- `think books` 列出書庫（有電子書檔的帶 `ebook`），`think book read <書> [--from <頁或章>] [--max <字數>]` 讀內容（PDF 一頁一頁、EPUB 一章一章，照 `next` 接著讀），`--find <字>` 在整本書裡找。
- `think highlight add --book <書> "<引文>"` 畫線：引文一定要照讀到的原文（標點一樣，空白不算），不能改寫、摘要或拼接不相鄰的句子，找不到就不建（exit 1）。同一段字出現好幾次加 `--near <頁或章>`；文章用 `--article <id>`（收件匣的先 `think inbox keep`），紙本書用 `--source "書名 p.32"`。畫線是新增的，直接建立。
- 把一本書的畫線整理到白板：自由白板用 `think highlight place <畫線 id> --space <白板>`（或 `apply` 的 `"type":"highlight"`）放畫線卡；心智圖等在節點的字寫 `think highlights` 給的 `mention`（`[[畫線 id|短的引文]]`），點了就打開書的那個位置。

## 先提議，同意才寫入

CLI 改現有的文章（`think article update` 的標題、內文）或白板（`think apply`、`think add`、`think update` 等）時，預設只提出提議：輸出的 JSON 有 `"proposed": { "places", "url" }`，stderr 寫「還沒有寫入」。這不是錯誤：把 `url` 給使用者，請他在網站上看差異、按「套用」。之後 `think read` 讀到的是含提議的內容，可以接著做。**只有使用者明確說可以直接寫入時才加 `--yes`。** 新增（新白板、新文章、存網址、收件匣、上傳）照舊直接完成。

## 衝突

exit code 3 代表你讀取之後有人（使用者在瀏覽器、或其他 AI）改了同一個元素或同一篇文章，那些內容沒有寫入。重新 `think read`（文章用 `think article read`），根據最新內容再做一次，不要硬蓋。

## 刪除

`think delete`、`think space delete`、`think article delete` 是軟刪除（資料庫裡標成刪除），但仍要先向使用者確認要刪哪些。刪除元素時，連在它上面的箭頭會一起刪除。刪除共用卡片只刪這個 space 的那一張，其他 space 的還在。

## 完成後

回報做了什麼，以及 space 的網址（輸出裡的 `url`）。使用者若開著那個 space，畫面會提示「有新的變更，重新整理以查看」。

相關 skills：`think-space-research`（搜尋、查資料）、`think-space-svg`（放圖）、`think-space-markdown`（放 markdown）、`think-space-organize`（整理 space）。完整說明：repo 的 `docs/cli.md`。
