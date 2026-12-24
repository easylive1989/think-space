# 0045. 每種元素只能是它畫成的型別；文章不能帶 <style>

- 狀態：採用
- 日期：2026-11-19

## 背景

資安審查發現會自己載入網頁的 iframe 元素、會改整頁樣式的 `<style>`。

## 決定與做法

- 元素的型別（2026-11-19，資安審查之後）：每個 kind 只能是它畫成的 Excalidraw 型別（`shared/src/elements.ts` 的 `fitsKind`：卡片、畫線卡、白板卡、嵌入是 `embeddable`，`image`、`frame` 各自的型別，`shape` 是矩形、菱形、橢圓、箭頭、線、手繪、文字與沒有可用連結的 `embeddable`）。Excalidraw 還有會自己載入網頁（不用點）的 `iframe` 與 `magicframe`，這裡沒有東西會產生：存檔收到就整批 400 `invalid_body`（`http/validation.ts`，素材庫的 `PUT` 也是），畫布讀到舊資料裡的不畫、貼上的擋掉、素材拖出來的馬上拿掉（`onlyHeld`），素材庫的 adapter 讀與存都略過帶這種元素的素材。e2e 在 `privacy`。

- 文章的 markdown 裡的 `<style>` 會被拿掉（2026-11-19，`web/src/cards/markdown.ts` 的 `SANITIZE`）：文章不能改整個頁面的樣子；要自己的樣式用 HTML 文章（在自己的 iframe 裡）。e2e 在 `privacy`。
