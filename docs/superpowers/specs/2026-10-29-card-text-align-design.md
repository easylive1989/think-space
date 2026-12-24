# 卡片文字對齊：設計

日期：2026-10-29。使用者選擇的方向：**整張卡一起設**（不是每段各自設），範圍是**便利貼、矩形／圓形框卡、文字卡**。Excalidraw 原生的矩形、菱形、圓形不在範圍內：它們的屬性面板本來就有「文字對齊」與「垂直對齊」。

## 1. 使用者看到的行為

- 選取一張或多張卡片時，工具列在字級旁邊多兩組按鈕：
  - 水平：置左、置中、置右
  - 垂直：置頂、置中、置底
- 點一下套用到所有選取的卡片；多張卡設定不同時，該組沒有按鈕是按下的狀態。
- 預設值與現在相同，舊卡片外觀不變：
  - 便利貼與文字卡：置左、置頂
  - 框卡：置中、置中
- 靜態顯示與編輯中都照設定排版。文字比卡片高時一律從頂端開始捲動，不會被切掉。
- 訪客看到的排版與擁有者相同；對齊不帶任何資料，不涉及隱私。

## 2. 資料格式

存在卡片元素的 `customData`，和 `fontSize` 一樣：

```
customData: { kind: "sticky", textAlign: "center", verticalAlign: "bottom" }
```

- `textAlign`：`left`、`center`、`right`；`verticalAlign`：`top`、`middle`、`bottom`（名稱與 Excalidraw 相同）。
- 等於該卡預設值時不存（拿掉欄位），所以舊資料與新資料一致。
- 無效值當成沒設。驗證函式 `cardTextAlign`、`cardVerticalAlign` 與預設值 `defaultCardAlign` 放在 `shared/src/elements.ts`，畫布與 CLI 共用。
- `web/src/canvas/element-mapping.ts` 的 `toInput` 會重建 `customData`，要把兩個欄位帶進去，否則存不進去。
- SQLite、Notion、搜尋都不用改：`customData` 在元素的 `data` 裡照常存與同步，從 Notion 重建時完整還原。

## 3. 排版

- 卡片加上 class：`align-left|center|right`、`valign-top|middle|bottom`（永遠是算好的實際值）。
- 水平：`text-align` 跟著 class。表格儲存格維持靠左。
- 垂直：卡片是 flex 直欄，內容包在一個子元素裡，`valign-middle` 給它 `margin-block: auto`、`valign-bottom` 給 `margin-top: auto`。用 auto margin 而不是 `justify-content: center`，因為後者在內容超出時會把頂端切掉、捲不到。
  - 框卡已經有 `.card-content > .card-text`，改成依 class 對齊。
  - 便利貼與文字卡的靜態顯示只有在 `valign` 不是 top 時才多包一層 `.card-text`，預設卡的 DOM 不變（效能與既有選取器）。
  - 編輯中，編輯器在非置頂時改為 `height: auto`（同框卡）。
- `CardView` 的 memo 比較要加上兩個欄位，只改對齊也要重畫。

## 4. 不做

- 每段各自對齊、原生 Excalidraw 圖形、think CLI 的對齊參數（CLI 之後需要再加）。
- 閃卡不帶對齊設定。
