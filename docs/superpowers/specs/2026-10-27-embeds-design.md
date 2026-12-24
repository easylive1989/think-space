# 在 space 中嵌入網頁與 YouTube

日期：2026-10-27
狀態：已確認（一般網頁採「連結卡＋可展開」）

## 目標

讀書時常會參考影片和網頁（作者訪談、書評、相關文章）。讓它們可以直接放進 space 的畫布，和便利貼、文字卡排在一起，也能被搜尋、被提及。

## 不做的事

- 不在伺服器抓取網頁內容（標題、縮圖、favicon）：伺服器替使用者去抓任意網址有 SSRF 風險，也會把網址洩漏給第三方服務。標題由使用者自己填，沒填就顯示網域。
- 不把「展開中」的狀態存起來：重新整理後一律回到輕量的預覽，確保打開 space 的速度不受嵌入數量影響。
- 不改既有的便利貼、文字卡、圖片、框。

## 使用方式

- 擁有者：工具列新增「嵌入」按鈕，跳出小對話框輸入網址（標題可選填），元素放在畫面中央。
- 也可以直接在畫布上貼上網址（Excalidraw 本身的行為：可嵌入的網址貼上時會變成 embeddable 元素）。
- 選取嵌入元素時，工具列可以改標題（和圖片標題的做法一樣）。

### YouTube

- 平常顯示影片縮圖（`https://i.ytimg.com/vi/<id>/hqdefault.jpg`，`loading="lazy"`）加上播放鍵與標題。
- 點播放鍵才換成 iframe：`https://www.youtube-nocookie.com/embed/<id>?autoplay=1`（保留網址中的 `t=` / `start=` 起始秒數）。
- 支援的網址：`youtube.com/watch?v=`、`youtu.be/`、`youtube.com/shorts/`、`youtube.com/embed/`、`m.youtube.com`、`music.youtube.com` 不支援（當一般網頁）。

### 一般網頁（連結卡＋可展開）

- 平常是連結卡：地球圖示、標題（沒填就用網域）、網域、「開新分頁」按鈕。
- 「展開」按鈕把卡片內容換成 iframe（`sandbox="allow-scripts allow-same-origin allow-popups allow-forms"`，`referrerpolicy="strict-origin-when-cross-origin"`）。
- 很多網站禁止被嵌入，瀏覽器不會告訴我們，因此展開時在下方固定顯示一行提示：「若一片空白，代表這個網站不允許嵌入，請改用開新分頁」。
- 只接受 `http:` / `https:` 網址，其他（`javascript:`、`data:`、`file:`）一律拒絕。

## 資料模型

- 新增元素類型 `embed`（`shared/src/model.ts` 的 `ELEMENT_KINDS`）。
- Excalidraw 元素：`type: "embeddable"`，`link` 是外部網址，`customData: { title }`。
- `ElementRecord.text` = 標題（沒填則為網址），讓搜尋與提及標籤都能用。網址本身也放進搜尋文字（`標題\n網址`）待實作時確認。
- `shared/src/elements.ts` 加 `buildEmbed()` 與 `parseEmbedUrl()`（判斷 YouTube／一般網頁、取出影片 id 與起始秒數），畫布與 CLI 共用。
- `web/src/canvas/element-mapping.ts`：`isCard` 仍只認 `thinkspace://card/`；新增 `isEmbed`；`toInput`／`fromRecord` 處理 `embed`。
- `validateEmbeddable`：卡片連結或 `parseEmbedUrl` 認得的網址。抽成模組層級的常數函式（順便解決 backlog 裡每次 render 重建的問題）。
- `renderEmbeddable`：卡片 → `CardView`；嵌入 → 新的 `EmbedView`。我們永遠自己畫內容，Excalidraw 不會自己產生 iframe。
- `onLinkOpen`：嵌入元素的連結圖示照常在新分頁開啟。

## 伺服器

- `server/src/http/validation.ts`：`kind: "embed"` 的 upsert 必須帶 `data.link`，且為 `http(s)` 網址。
- Notion：`Kind` 多一個 `embed` 選項（Notion API 寫入不存在的 select 選項時會自動建立）；重建時 `ELEMENT_KINDS` 已包含它。
- 不需要新的資料表或 migration。

## 隱私

- 網址與標題存在元素資料裡，與其他元素一樣：隱藏 space 的元素不會經由任何 API 給訪客，提及標籤也走既有的隱藏處理。
- privacy e2e 新增：隱藏 space 裡的嵌入網址與標題不能出現在訪客取得的任何回應中。
- 訪客瀏覽公開 space 時，瀏覽器會向 `i.ytimg.com` 取縮圖；這只發生在公開 space。
- 目前網站沒有 CSP；日後若加上，要允許 `frame-src https:`、`img-src https://i.ytimg.com`。

## 效能

- 打開 space 時沒有任何 iframe；YouTube 縮圖是 lazy 的 `<img>`，一般網頁卡片是純 HTML。
- `EmbedView` 用 `memo`，和 `CardView` 一樣不因存檔狀態變化重新 render。
- perf e2e 情境加入幾十個嵌入元素，確認仍符合「500 元素 1 秒內打開、平移 ≥ 50fps」。

## 測試

- 單元：`parseEmbedUrl`（各種 YouTube 網址、起始秒數、非 http 網址）、`buildEmbed`、`toInput`／`fromRecord`、伺服器驗證。
- e2e：canvas（新增嵌入、重新整理後還在、點播放才出現 iframe）、privacy、perf。

## 拆分（一次一個）

1. 資料模型與伺服器驗證（`embed` kind、`buildEmbed`、`parseEmbedUrl`）。
2. YouTube 嵌入（工具列按鈕、對話框、縮圖、點擊播放、改標題）。
3. 一般網頁連結卡與展開。
4. privacy 與 perf e2e。
5. （可選）think CLI：`think add embed --url ...`、`apply` 支援 `"type":"embed"`。
