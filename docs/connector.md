# Claude connector：讓 Claude、ChatGPT、Muse 讀寫 Think Space

Think Space 是一個遠端 MCP server，網址是你自己的網站加 `/mcp`：下面的 `https://<你的網址>` 都換成你的網站，不要照抄別人的（token 會送到那個網站）。加進 Claude 之後，Claude（claude.ai 網頁、桌面 App、手機 App）可以搜尋、讀白板、讀文章、看收件匣、書庫與畫線；授權時勾「也允許修改」的話，也能新增筆記與資料夾、改文章、存網址、處理收件匣、建白板、在白板上加卡片與箭頭、改卡片。**不能刪除任何東西**。設計見 [docs/superpowers/specs/2026-11-13-claude-connector-design.md](superpowers/specs/2026-11-13-claude-connector-design.md)。

## 在 claude.ai 加進來（網頁、桌面 App、手機共用）

1. claude.ai →「設定」→「Connectors」→「新增自訂 connector」（Add custom connector）。
2. 名稱填「Think Space」，網址填 `https://<你的網址>/mcp`，其他欄位（OAuth Client ID／Secret）留空。
3. 按「連接」（Connect）：瀏覽器會開 Think Space 的「允許 Claude 使用你的 Think Space？」頁。沒登入的話先登入，登入後回到這一頁。
4. 要讓 Claude 也能新增與修改就勾「也允許修改」（預設不勾，只能讀），按「允許」，回到 Claude 就連好了。手機的 Claude App 會跟著有。

之後想改權限（只讀 ↔ 可寫）：在 Claude 中斷 Think Space 再連一次，授權頁重新選。

在對話裡用：打開對話框的工具選單，確認 Think Space 有開，然後直接問，例如「在 Think Space 找我關於快思慢想的筆記」「讀『原子習慣』那個白板，幫我整理重點」「把這段對話整理成一篇筆記放進『讀書』資料夾」「建一個白板，把這幾個想法畫成便利貼並用箭頭連起來」。

## 在 ChatGPT 加進來（2026-11-20）

ChatGPT 也能用同一個網址連進來，走同一個授權頁，能做的事和 Claude 一樣。

1. ChatGPT（網頁）→「設定」→ Apps／Connectors（自訂 MCP server 的地方；ChatGPT 的選單名稱、要不要先開 developer mode 會依方案變）→ 新增自訂的 MCP server。
2. 網址填 `https://<你的網址>/mcp`，驗證選 OAuth，Client ID／Secret 留空（Think Space 讓 ChatGPT 自己註冊）。
3. 瀏覽器會開「允許 ChatGPT 使用你的 Think Space？」頁，勾不勾「也允許修改」照你的意思，按「允許」就回到 ChatGPT。

Think Space 只把授權送回 ChatGPT 的 `https://chatgpt.com/connector_platform_oauth_redirect`（或 `https://chatgpt.com/connector/oauth/<id>`）。授權的回應帶 `iss`（RFC 9207），所以 ChatGPT 用的是前面那個固定的網址。

## 在 Meta 的 Muse 加進來（2026-12-10）

Muse（Meta 的 AI，網頁在 muse.ai，也有 App）也能用同一個網址連進來，走同一個授權頁，能做的事和 Claude 一樣（預設只能讀，勾「也允許修改」才能寫；改既有的文章與白板是提議，在網站上同意才寫入）。

1. Muse →「設定」→「Connectors」→「新增自訂 connector」（Add custom connector；也可以直接在對話裡請 Muse 幫你加），網址填 `https://<你的網址>/mcp`，驗證選 OAuth。
2. 瀏覽器會開「允許 Muse 使用你的 Think Space？」頁，勾不勾「也允許修改」照你的意思，按「允許」就回到 Muse。

Think Space 只把授權送回 Muse 的這三個網址（一字不差，`server/src/domain/oauth.ts` 的 `MUSE_CALLBACKS`）：`https://agent.meta.ai/api/hatch/oauth/callback`、`https://muse.ai/api/hatch/oauth/callback`、`https://platform.muse.ai/oauth/credential-test/callback`。Meta 沒有公開這幾個網址，是 Muse 註冊時送來的；它換了網址時註冊會被擋（`invalid_redirect_uri`），伺服器的 log 會有一行 `oauth: refused a client registration for its redirect_uris [...]` 寫出它要的網址，確認是 Meta 的網域再加進白名單。

## 在 Claude Code 用

```bash
claude mcp add --transport http think-space "https://<你的網址>/mcp"
```

第一次用時 `/mcp` 會開瀏覽器走同一個授權頁。也可以直接用 API token（「帳號」頁新增的，或伺服器 `.env` 的 `THINK_API_TOKEN`），不走 OAuth（API token 一律可讀可寫）：

```bash
claude mcp add --transport http think-space "https://<你的網址>/mcp" --header "Authorization: Bearer <THINK_API_TOKEN>"
```

## 中斷連線

- 設定「AI 連線與 API token」的「連接的 AI」列出每一次按「允許」的連線（Claude、ChatGPT、Muse、Claude Code），每個寫著「可讀可寫」或「只能讀」，「中斷連線」之後它馬上用不了。
- 「登出所有裝置」也會中斷所有連線。
- 一個連線 90 天沒用就自動失效，要在那個 AI 重新連接。

## 有哪些工具

| 工具 | 做什麼 |
| --- | --- |
| `search` | 全域搜尋白板、卡片、文章、書、畫線 |
| `list_spaces`、`read_space` | 列出白板、讀一個白板的所有元素；心智圖讀成一棵樹（`root`：每個節點的 id、version、字、子節點，主分支的顏色、收合、中心的左右；長的字截短，`full: true` 給全文）；系統循環圖讀成 `chart`（id、version）、`variables`（變數，照做出來的順序：id、version、字、`color`、`mentions`；長的字截短，`full: true` 給全文）、`links`（連線：id、version、`from` 原因、`to` 結果、`sign` 是 `+` 或 `-`、`delay`）與 `loops`（算出來的每個迴路：`label`（R1、B1）、`kind`（`R` 增強、`B` 調節）、`name`、`hidden`、經過的 `variables` 與 `links`） |
| `list_folders`、`list_articles`、`read_article` | 文件的資料夾、文章清單、讀一篇（`read_article` 也讀得到收件匣裡抓了全文的文章，`inbox: true`） |
| `lookup` | 查 `[[id|…]]` 提及指到什麼 |
| `list_inbox` | 收件匣：訂閱帶來的條目與送進來的文章，帶有沒有全文、翻譯過沒、還剩幾天 |
| `list_todos` | 待辦：要做的（預設），或已結束的（`state: "ended"`，最近 200 件：做完了的帶 `result`、不做了的） |
| `list_books`、`read_book`、`list_highlights` | 書庫與畫線：`read_book` 讀有電子書檔的書的內容（PDF 一頁一頁、EPUB 一章一章，`find` 找字） |
| `list_library` | 素材庫（白板上的 Excalidraw 素材庫）：每個素材的 id、名稱、大小、組成的圖形、裡面的字、能不能放；`query` 依名稱與字篩選 |

寫的工具（要勾「也允許修改」，沒勾的連線呼叫會被拒絕、什麼都不改）：

| 工具 | 做什麼 |
| --- | --- |
| `create_note`、`create_folder` | 新增筆記（可指定資料夾，預設未分類）、新增資料夾 |
| `edit_article`、`move_article` | 改文章的標題或內文（要帶讀到的 version，別人先改過就衝突、不寫入）、搬到別的資料夾或未分類 |
| `save_url` | 存網址成文章：不給資料夾放進收件匣（「存網址」），給了放進文件的那個資料夾；存過的回那篇；YouTube 影片要在網站上存 |
| `add_to_inbox` | 把任何格式的內容（markdown 或 HTML）送進收件匣，列在自己的名稱下（例如「每日新聞」）；同一個 key 還在收件匣就取代它 |
| `add_todo` | 新增一件待辦：`{ text }`，一句話，最多 300 字，直接加進清單。標成做完、改字要在網站上做 |
| `save_inbox_item`、`keep_article`、`skip_inbox_item`、`unskip_inbox_item` | 收件匣的抓全文（留在收件匣）、放到文件（資料夾或未分類）、略過與一小時內的復原；30 天內沒放到文件的會被刪掉，略過的一小時後刪掉 |
| `create_space` | 新增白板；`kind: "mindmap"` 是心智圖（中心主題是白板名稱），`kind: "loops"` 是系統循環圖（空的） |
| `add_to_space` | 在白板上加便利貼、框、嵌入、素材庫的素材（`{ type: "library", item: <id 或完整名稱>, x, y }`，照原本大小、整組一起選取；箭頭接在它最大的形狀上）、箭頭（可以有 `label`、`stroke`），以及 Excalidraw 的原生元件：`shape`（矩形、菱形、橢圓，可以有置中的 `label`）、`text`（獨立文字）、`line`（直線、折線，可以有箭頭）、`draw`（手繪線）、`image`（`upload_image` 給的 id）、`page`（互動頁卡：`{ type: "page", page: <upload_page 給的 id>, title?, cover?: <upload_image 給的 id>, x, y, width?, height? }`）；顏色用名稱（`stroke`：black、gray、red、orange、green、blue、purple；`fill`：yellow、orange、green、blue、pink、white、gray）。一次寫入 |
| `update_card` | 改便利貼的文字與底色、獨立文字的字、圖形的 `label`，任何元素的位置與大小（要帶讀到的 version） |
| `add_to_mindmap` | 心智圖：在一個節點底下加一棵或幾棵分支（`{ space, parent, after?, nodes: [{ text, ref?, children? }] }`，`children` 可以一次加好幾層；`after` 是放在哪個子節點後面，`null` 放最前面，沒給放最後；一次最多 500 個）。回每個新節點的 id。一次寫入，有一個不行就都不寫 |
| `update_mindmap` | 心智圖：改節點（`{ space, changes: [{ id, version, text?, parent?, after?, color?, folded?, layout? }] }`）：字、搬到別的節點底下或換順序（連底下的分支）、主分支的顏色（資料夾的顏色）、收合、中心的 `layout`（`right` 全部往右、`radial` 主分支散在中心四周、`balanced` 左右）。要帶讀到的 version，別人先改過就衝突、什麼都不寫。不能刪節點。自由白板的 `add_to_space`、`update_card` 不能用在心智圖上，反過來也是 |
| `add_to_loopdiagram` | 系統循環圖：加變數與連線，兩種寫法擇一。`{ space, variables?: [{ text, ref?, color? }], links?: [{ from, to, sign?, delay? }] }`：`from` 是原因、`to` 是結果（`ref` 或讀到的 id）；`sign` 是 `+`（預設，原因變多結果跟著變多）或 `-`（原因變多結果變少），`delay: true` 是效果要過一段時間才出現；字和圖上已有的變數一樣是錯誤（要連到它就用它的 id），兩個變數之間同一個方向只能有一條。或 `{ space, mermaid }`：一段 Mermaid 的 `flowchart`，線上寫 `+`、`−`，加「延遲」，字一樣的就是圖上那個變數。不用給位置（自動排版），迴路與 R／B 由圖自己算。一次最多 500 個變數、1,000 條連線。回每個新變數與連線的 id、Mermaid 接到的已有變數（`matched`）與寫入後的迴路（`loops`）。一次寫入，有一個不行就都不寫 |
| `update_loopdiagram` | 系統循環圖：改變數、連線與迴路的名稱（`{ space, changes: [{ id, version, text?, color?, sign?, delay?, reverse?, from?, to?, loops? }] }`）：變數的字、底色（`null` 拿掉）；連線的 `+`／`-`、延遲、反過來、改接到別的變數；`chart` 的 `loops: [{ links, name?, hidden? }]` 替迴路取名字（`""` 或 `null` 拿掉）、藏起或顯示標記，用迴路經過的每一條連線的 id 指定是哪一個（`read_space` 的 `loops` 列出）。要帶讀到的 version，別人先改過就衝突、什麼都不寫。不能刪變數或連線。別種白板的工具不能用在系統循環圖上，反過來也是（拒絕時說該用哪個） |
| `upload_image` | 上傳圖片：`url`（伺服器自己抓，不能是內部網路）、`svg`（SVG 文字，最多 200 KB）或 `data`＋`mediaType`（base64，最多 10 MB）三選一，存成網站的圖片（算進帳號的空間）。回 `{ id, width, height, markdown }`：`id` 放上白板，`markdown` 寫進 `create_note`、`edit_article` 的內文就是文章裡的圖 |
| `upload_page` | 上傳互動頁：`{ html, title? }`，一個自己包好的 HTML（最多 5 MB；裡面的 script 照跑，但在 sandbox 裡、拿不到網站的任何東西、不能連外，外部的 script、字型、圖片都載不到）。回 `{ id, title, bytes, markdown }`：`id` 放上白板，`markdown` 寫進文章是一個框。參數要整個寫出 HTML，大的檔案請用 CLI 的 `think page upload`。見 `skills/think-space-figures` |

## 修改要先同意（2026-12-02）

connector 改**現有的**文章（`edit_article`）與白板（`add_to_space`、`update_card`、四種圖的 `add_to_*`、`update_*`）不會直接寫入：它提出一份提議，工具回答 `proposed: true` 與網址，等你在網站上看差異、按「套用」（可以一處一處接受或拒絕，套用後可以「復原這次」）。導覽列的「提議」列出所有在等的。AI 沒有辦法自己同意。

- 新的東西照舊直接做：`create_note`、`create_space`、`create_folder`、`save_url`、`add_to_inbox`、`add_todo`、收件匣的處理、`upload_image`、`upload_page`、`move_article`；HTML 文章的內文也照舊。
- `read_article`、`read_space` 讀到的是含提議的內容（`proposed: true`），所以 AI 可以接著改同一份提議。
- 那篇文章或那個白板有別人的提議在等（網站的 AI 生成或另一個連線）時，工具會被拒絕並說明原因。
- 用 API token 連 `/mcp` 的腳本也一樣是提議；請求帶 header `x-think-apply: yes` 才直接寫。

## 安全

- 只有擁有者按「允許」才拿得到 token；授權只會送回 claude.ai／claude.com 或這台電腦（`localhost`），別的網址註冊不了。
- 寫入是另一個 scope（`think:write`），只有勾「也允許修改」的連線有；沒有刪除的工具。
- token 只能用在 `/mcp`，不能打網站的 `/api/*`；資料庫只存它的 SHA-256。
- `/mcp` 不認 cookie，所以別的網站不能借瀏覽器的登入呼叫它。
- 若 Cloudflare 的 Bot Fight Mode 或 WAF 擋到 Anthropic 的 IP（`160.79.104.0/21`），要在 Cloudflare 放行 `/mcp`、`/.well-known/*`、`/api/oauth/*`。
