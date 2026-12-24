# CLI 與 Claude connector 用素材庫的元件

2026-11-19，Paul：「cli 或 mcp 能使用這些資料庫的元件嗎」（附素材庫面板的截圖：火柴人、K8s 圖示、資料庫圖示…），確認目前不行後說「做這個吧」。

素材庫（[設計](2026-11-04-excalidraw-library-design.md)）存在 SQLite `excalidraw_library`，只有網頁畫布的素材庫面板用得到。CLI 的 `think apply` 與 connector 的 `add_to_space` 只能加便利貼、框、圖片（CLI）、嵌入、箭頭。這次讓兩邊都能**列出素材**並**把素材放到白板上**，放上去和在畫布上從素材庫拖出來一樣：一組 Excalidraw 原生元素。

## 決定

- 指定素材用素材的 `id`（Excalidraw 給的，穩定），或**完整的名稱**（只有一個素材叫這個名字時）。很多從 libraries.excalidraw.com 來的素材沒有名稱，所以列出時一定給 id。
- 放的位置是素材整體的左上角（白板座標）；沒給 x、y 時，connector 照現在的規則排在白板內容的右邊（整組一起移）。CLI 的 `apply` 照現在一樣一定要給 x、y。
- 可以放進框（`frame`），規則和便利貼一樣。
- **不縮放**：照素材原本的大小放（縮放要改每個點、線寬、字級，先不做；之後要再加 `scale`）。
- 素材裡有**圖片**（`.excalidrawlib` 不帶圖檔）或**卡片、嵌入**（`embeddable`、`iframe`：從我們畫布加進素材庫的便利貼、嵌入、畫線卡、白板卡）的：不能放，回一句說明，什麼都不寫。列出時標 `placeable: false` 與原因。
- 箭頭可以接到這次放的素材（`from`／`to` 用素材的 `ref`）：接在素材裡**面積最大、可以綁箭頭的元素**（矩形、菱形、橢圓、文字、框）上；素材裡沒有這種元素（例如只有線條的火柴人）就拒絕。
- 原生元素照舊不進搜尋。
- 只讀的 connector 連線可以列素材，不能放。

## 轉換（`shared/src/library-items.ts`，CLI 與 connector 共用）

大致照 Excalidraw 把素材放上畫布的做法（換 id、跟著換參照），另外包一個群組：

1. 拿掉 `isDeleted` 的元素。
2. 每個元素換新的 id；`groupIds`、`boundElements`、`containerId`、箭頭的 `startBinding`／`endBinding`、`frameId` 指到素材裡的就換成新的 id，指到素材外的拿掉（綁定變成 `null`，`frameId` 變成 `null`）。
3. 所有元素再加一個新的共同群組（放在 `groupIds` 最後），點一下就選到整個素材、一起移動；只有一個元素、或素材裡有框時不加（Excalidraw 不讓框和框裡的東西在同一個群組）。
4. 平移到指定位置（只改 `x`、`y`，線與箭頭的 `points` 是相對的不用改）。
5. 新的 `seed`、`versionNonce`，`version` 1、`updated` 現在；`index` 由 `SpaceDraft` 接在最後（照素材裡原本的順序）。
6. 存成 `ElementInput`：`frame` 是 kind `frame`（text 是框名稱），文字元素是 kind `shape`、text 是它的字，其他是 kind `shape`、text 空的（和 `web/src/canvas/element-mapping.ts` 的 `toRecord` 一樣）。
7. 放進框時：沒有 `frameId` 的元素設成那個框（素材裡自己的框和框裡的東西不動）。

`SpaceDraft.addLibraryItem(item, { x, y, frame })` 回傳 `{ ids, anchor }`（`anchor` 是箭頭要接的元素，沒有是 `null`）。`describeLibraryItem(item)` 給列出用的摘要；`findLibraryItem(items, ref)` 找素材（id 優先，再找名稱；名稱重複時要求用 id）。

其他限制（review 之後）：一次寫入最多 2000 個元素（和 `PUT …/elements` 一樣，超過就請分幾次放），單一元素超過 1 MB 的素材不能放；自動排位置時整個素材原樣平移（素材裡的箭頭保留彎折），只重畫從外面接進來的箭頭；`think apply` 的素材 ref 只能當箭頭的 `from`／`to`，不能拿來 `update`、`delete`（只會動到其中一個形狀）。

## Claude connector

- 新的只讀工具 `list_library`：參數 `query`（選填，比對名稱與素材裡的字，不分大小寫）、`limit`（預設 100）。回 `{ total, items: [{ id, name, width, height, elements, shapes: { rectangle: 2, text: 1, … }, texts: ["MySQL"], placeable, reason? }] }`（`texts` 最多 5 個、每個最多 40 字）。
- `add_to_space` 的 `items` 多一種 `{ type: "library", ref?, item, x?, y?, frame? }`；回傳的 `created` 那一項帶 `ids`（這個素材放上去的所有元素）。
- `read_space`：原生元素多帶 `group`（最外層的群組 id），讓 Claude 看得出哪些是同一個素材。
- server instructions 與 `add_to_space` 的說明加上素材。

## CLI

- `think library [--query <字>]`：列出素材（和 `list_library` 同樣的摘要）。用既有的 `GET /api/library`（API token 已經是擁有者）。
- `think apply` 多一種 `{"op":"add","type":"library","ref":"db","item":"<id 或名稱>","x":0,"y":0,"frame":"f1"}`，`from`／`to` 用 `ref` 接箭頭。素材庫在第一個 library 操作時才讀一次。

## 伺服器

不用改 API 與資料表。connector 直接用 `services.library.get()`。

## 測試

- shared 單元測試：轉換（新 id、群組、綁定、容器、框、平移、刪除的、指到外面的）、摘要、找素材、拒絕圖片與卡片、`addLibraryItem` 接箭頭的元素。
- server：`list_library`、`add_to_space` 的 library 項目（含拒絕與只讀）。
- cli：`think library`、`apply` 的 library 操作。
- e2e：見下面「e2e 測試案例」（Paul 確認後才實作）。

## e2e 測試案例

`connector` 情境（用 `PUT /api/library` 先放好三個素材：有名稱的「資料庫」（矩形＋綁在裡面的文字「DB」＋橢圓，已經是一個群組）、沒有名稱的火柴人（只有線條與圓）、有圖片元素的「截圖」）：

1. `list_library` 列出三個：id、名稱（火柴人是 `null`）、大小、`texts` 有「DB」，「截圖」是 `placeable: false`；`query: "db"` 只列出「資料庫」。
2. `add_to_space` 一次放「資料庫」在 (400, 100)、放一張便利貼、從便利貼拉箭頭到「資料庫」：`read_space` 看到新元素的位置對（素材左上角在 (400, 100)）、文字「DB」、箭頭兩端是便利貼和素材的矩形、所有新元素同一個 `group`。
3. 同一次再用 id 放第二個「資料庫」：元素 id 都和第一個不同。
4. 打開網頁畫布：兩組都畫出來，「DB」在矩形裡；點一下素材選到整組（選取框包住整個素材），拖一下整組一起移動。
5. 不給 x、y 的火柴人排在白板內容的右邊，整組一起移過去。
6. 拒絕、什麼都不寫：放「截圖」、放不存在的素材、箭頭接到火柴人（沒有可以綁的元素）；白板的 `revision` 不變。
7. 只讀的連線：`list_library` 可以，`add_to_space` 放素材被拒絕。

`cli` 情境：

8. `think library` 列出素材；`think apply` 建一個框、把「資料庫」用名稱放進框裡：`think read` 看到元素的 `frameId` 是那個框；畫布上素材在框裡，移動框時一起移動。

`privacy` 不用加：`/api/library` 對訪客的 401 已經在裡面，connector 的工具只有拿得到 token 的擁有者能用。
