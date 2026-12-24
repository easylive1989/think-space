# 0078. 白板上新畫的圖形用一組固定的預設樣式

- 狀態：採用
- 日期：2026-12-14
- 相關：[0001 畫布用 Excalidraw](0001-excalidraw-canvas.md)；程式在 `shared/src/shape-style.ts`

## 背景

白板上 Excalidraw 的原生元件（矩形、菱形、橢圓、文字、線、箭頭）原本用 Excalidraw 的預設：手繪抖動、手寫字體 Excalifont、曲線箭頭，和網站其他地方乾淨的無襯線介面不搭。開發者看過幾種只改元件設定的做法（填色方式、線寬、線型、轉角、字體、配色、箭頭形狀）後，選了這一組。條件是不 fork、不改 Excalidraw 畫圖的程式，只用它本來就有的設定。

## 決定與做法

- **新畫的元件：** 線條筆直（`roughness` 0）、線寬 2、實線、填色方式「填滿」、圓角、字體 Nunito（Excalidraw 的「一般」字體），箭頭是直線（`sharp`），頭型維持 Excalidraw 預設的開口箭頭。底色不改，還是透明。
- **畫布：** `CanvasPage` 的 `initialData.appState` 帶 `NEW_SHAPE_APP_STATE`（Excalidraw 的 `currentItem*`），只決定新畫的東西。使用者照樣可以在樣式面板改任何一項，Excalidraw 會記住最後選的值給下一個新元件（例如箭頭類型換成曲線或折線）。
- **Claude connector 與 CLI：** `shared/src/native-elements.ts` 建的圖形本來就是筆直、線寬 2、實線、圓角、直線箭頭；字體改成同一個 `SHAPE_FONT_FAMILY`（Nunito）。
- **已經畫好的不動：** 不寫 migration，舊的元件保留原本的樣式。
- **中文：** Nunito 沒有中文字，Excalidraw 只替 Excalifont 配了中文手寫字型（Xiaolai），所以 Nunito 裡的中文由瀏覽器用系統的黑體畫，和網站介面的字一致。
- **測試：** `shared/test/native-elements.test.ts` 檢查 connector 與 CLI 建的圖形和畫布的預設一致；e2e `toolbar` 的 6b 在白板上畫矩形、箭頭與文字，檢查存進 SQLite 的樣式。
