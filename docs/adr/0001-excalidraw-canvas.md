# 0001. 畫布用 Excalidraw，卡片是 embeddable 元素

- 狀態：採用
- 日期：2026-10-26
- 相關：設計文件 [2026-10-26-think-space-design.md](../superpowers/specs/2026-10-26-think-space-design.md)（[`186aa735`](https://github.com/easylive1989/think-space/commit/186aa735)，2026-10-26）；設計文件 [2026-10-27-embeds-design.md](../superpowers/specs/2026-10-27-embeds-design.md)（[#7](https://github.com/easylive1989/think-space/pull/7)，2026-10-27）

## 背景

白板要能自由擺放便利貼、圖片、嵌入的網頁與影片、框、箭頭，又要能在卡片裡打字、提及。自己寫畫布成本太高，所以選 Excalidraw，並把網站自己的卡片做成 Excalidraw 的 embeddable 元素。

## 決定與做法

- 用 Excalidraw 0.18.1（版本固定）。安裝時 `web/scripts/patch-excalidraw.mjs`（web 的 `postinstall`）改它的 dev 與 prod build：iframe 類元素（卡片、嵌入）不畫 ↗ 連結圖示，也不算點到連結（沒有游標、提示；訪客在桌機點卡片不會選取或啟用它，所以 `styles.css` 讓卡片裡的提及在卡片沒啟用時也能點，手機點卡片中間照樣會選取）；canvas 也不再畫卡片與嵌入的底色方塊與框線（2026-11-18，卡片自己畫圓角與陰影，元素的 `backgroundColor`、`strokeColor` 照舊存著）。升級前看 `docs/backlog.md`。

- 卡片是 `embeddable` 元素：link 為 `thinkspace://card/<id>`，`customData.kind` 是 `sticky`（畫線卡是 `quote`）。

- 卡片文字存在 `ElementRecord.text`，不在 Excalidraw 的資料裡。

- 便利貼的編輯器是 TipTap（`sticky-doc.ts` 轉成純文字）；非編輯中的卡片只顯示靜態 HTML，這是為了效能。

- 嵌入（kind `embed`）也是 `embeddable` 元素：link 是外部 http(s) 網址，`customData.title` 是標題，`text` 是「標題＋網址」。由 `EmbedView` 自己畫：影片只顯示縮圖、網頁是連結卡，按了才載入 iframe（效能）。網址格式由 `shared/src/embeds.ts` 的 `parseEmbedUrl` 判斷。

- Excalidraw 原生的文字工具寫的字（獨立的，或在原生矩形、菱形、圓形裡）都不出現在搜尋結果，只有箭頭上的標籤搜得到（`server/src/search/search.ts` 的 `ONLY_ARROW_LABELS`）。

- 手機（觸控螢幕）上每個輸入框的字至少 16px（`styles.css` 最後的 `(pointer: coarse)`）：iOS 點到小於 16px 的欄位會自動放大頁面且不縮回，整個網站就變得可以左右滑。卡片字保留自己的大小（預設 14px），所以 iOS 上開著畫布時 viewport 加 `maximum-scale=1`（`web/src/ui/no-focus-zoom.ts`）。
