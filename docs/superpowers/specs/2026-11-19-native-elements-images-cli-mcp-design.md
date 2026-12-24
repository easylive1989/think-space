# CLI 與 Claude connector：白板原生元件與圖片

2026-11-19，Paul（接在[素材庫](2026-11-19-library-items-cli-mcp-design.md)之後，附 Excalidraw 工具列的截圖：矩形、菱形、橢圓、箭頭、線、手繪、文字、圖片）：「讓 connector 和 cli 也可以使用 excalidraw 的這些原生元件，也要讓他們可以在文章中插入圖片」。

## 現況

- `add_to_space`／`think apply` 只能加便利貼、框、嵌入、素材、綁兩端的箭頭（CLI 另外有圖片）。原生圖形只有畫布（與白板 AI，在瀏覽器裡建）能畫。
- 圖片：CLI 的 `think add image`、`apply` 的 `image` 上傳本機檔案放上白板；connector 沒有任何上傳圖片的方法。
- 文章：markdown 裡寫 `![說明](/api/files/<id>/display)` 就是圖片，但 CLI 沒有單獨上傳的指令，connector 拿不到 file id。

## A. 白板的原生元件

`add_to_space` 的 `items` 與 `think apply` 的 `add` 多這幾種（座標都是白板座標，可以放進 `frame`、有 `ref`）：

| type | 欄位 | 是什麼 |
| --- | --- | --- |
| `shape` | `shape`（`rectangle`、`diamond`、`ellipse`）、`x`、`y`、`width`、`height`（預設 160×100）、`stroke`、`fill`、`label` | 矩形、菱形、橢圓；`label` 是綁在裡面、置中的字（和畫布上雙擊圖形打字一樣） |
| `text` | `text`、`x`、`y`、`fontSize`（預設 20）、`color` | 獨立的文字 |
| `line` | `points`（至少 2 點的 `[x, y]`，白板座標）、`arrowhead`（`none` 預設、`end`、`both`）、`stroke` | 不接任何東西的直線、折線或箭頭 |
| `draw` | `points`（至少 2 點）、`stroke` | 手繪線 |
| `image` | `image`（`upload_image` 或 `think file upload` 給的 file id）、`title`、`x`、`y`、`width`、`height`（沒給照圖片比例，最長邊 800） | 圖片（CLI 照舊也能用 `file` 直接傳本機檔） |

- 顏色用名稱，和白板 AI 同一組（`shared/src/canvas-plan.ts`）：`stroke`／`color` 是 `black`（預設）、`gray`、`red`、`orange`、`green`、`blue`、`purple`；`fill` 是 `yellow`、`orange`、`green`、`blue`、`pink`、`white`、`gray`，沒給是透明。
- 既有的 `arrow`（綁兩端）多 `label`（箭頭上的字，搜得到，和畫布一樣）與 `stroke`；兩端可以是圖形、文字、圖片、卡片（不能是框、線、箭頭）。
- 元素長得和畫布畫的一樣（`roughness` 0、線寬 2、Excalidraw 的字型），存成 kind `shape`（文字的 `text` 是它的字），所以搜尋、卡片牆、匯出照舊（原生文字不進搜尋，箭頭的字進）。
- 建元素的程式放在 `shared/src/native-elements.ts`（CLI 與 connector 共用），字的寬高用 `export-canvas.ts` 的 `wrapText` 算；`SpaceDraft` 多 `addShape`、`addText`、`addLine`、`addDraw`，`addArrow` 多 `label`、`stroke`。
- `update_card`／`think update`：多能改圖形的 `label`、文字元素的 `text`；移動、改大小照舊（圖形的字跟著走）。線與手繪只能移動。
- `read_space`／`think read`：圖形帶 `label`，線帶 `points`，都帶 `stroke`、`fill`（顏色名稱，認不得的給色碼）。
- 一次最多 100 項、文字 5000 字、一條線最多 1000 點。

## B. 圖片

- connector 新的寫入工具 `upload_image`（要「也允許修改」），三選一：
  - `url`：伺服器自己抓（`safe-fetch.ts`：只准 http(s)、擋內部網路、10 秒），
  - `svg`：SVG 文字（最多 200 KB），
  - `data` 加 `mediaType`：base64（解開後最多 10 MB）。
  
  走和網站上傳一樣的檔案流程（`files`，轉成 WebP，SVG 由 sharp 畫成點陣，不跑任何 script），算進帳號的空間上限（`quota_exceeded`），進 R2 的檔案備份。回 `{ id, width, height, markdown: "![說明](/api/files/<id>/display)" }`。
- 放上白板：`add_to_space` 的 `image` 項目用這個 id。
- 放進文章：`create_note`、`edit_article` 的內文寫回傳的 `markdown`。不另外加參數。
- CLI：
  - `think file upload <圖片檔> [--title <說明>]`：上傳，印出 `{ id, width, height, markdown }`。
  - `think article create|update --file notes.md`：markdown 裡指到本機圖片的 `![…](相對或絕對路徑)`（SVG、PNG、JPEG、WebP、GIF）自動上傳、換成 `/api/files/<id>/display`，網址（http(s)、`/api/…`）不動；讀不到的檔案整個指令失敗、什麼都不寫。`--text`、`--stdin` 的相對路徑以目前目錄為準。
- 隱私照舊：只有公開文章內文或公開白板用到的圖片訪客拿得到，其他和不存在的一樣 404。

## 測試

- shared：每種元件的 builder（大小、顏色、label 綁定、線的點與邊框）、`SpaceDraft` 新方法、`update` 改 label。
- server：`add_to_space` 新項目與拒絕、`update_card` 改字、`upload_image` 三種來源（含擋內部網址、太大、壞檔、只讀連線、空間上限）。
- cli：apply 新操作、`think file upload`、文章的本機圖片上傳與換址。
- e2e：見「e2e 測試案例」，Paul 確認後才實作。

## e2e 測試案例

`connector` 情境：

1. `add_to_space` 一次畫：有 label 的藍底矩形、菱形、橢圓、紅字的獨立文字、有箭頭的折線、手繪線，與一條從矩形到菱形、寫著字的箭頭。`read_space` 讀回每一個的種類、位置、label、顏色與箭頭兩端。打開畫布拖動矩形，它的 label 與箭頭跟著移動（證明是真的原生元素）。
2. `update_card` 改矩形的 label、文字元素的字；在畫布上雙擊矩形，編輯框裡是新的字。
3. `upload_image` 用 SVG 文字上傳，再用 `add_to_space` 的 `image` 放上白板，畫布載入那張圖（`/api/files/<id>/display` 回 200）。也用 `url`（測試伺服器上的 PNG）上傳一次。
4. `create_note` 的內文放 `upload_image` 給的 `markdown`：閱讀頁的文章裡有那張圖並載入成功。文章隱藏時訪客拿那張圖是 404；公開後訪客開 `/read/<id>` 看得到圖。
5. 只讀的連線：`upload_image` 被拒絕，伺服器上沒有多出檔案。

`cli` 情境：

6. `think apply` 畫矩形（有 label）、文字、線、手繪與接到矩形的箭頭：`think read` 列出它們，畫布上拖動矩形時 label 與箭頭跟著動。
7. `think file upload` 印出 id 與 markdown；`think article create --file notes.md`（裡面 `![圖](pics/a.png)`）自動上傳那張圖並換址，閱讀頁看得到圖；指到不存在的圖片時指令失敗、沒有新文章。

`privacy` 情境：

8. 只用在隱藏文章裡的上傳圖片，訪客拿是 404，和不存在的檔案一樣。
