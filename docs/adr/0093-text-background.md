# 0093. 文字底色的寫法

- 狀態：採用
- 日期：2026-12-20
- 相關：[0002](0002-text-color.md)（部分文字變色）、[0012](0012-highlights.md)（畫線）；[#396](https://github.com/easylive1989/think-space/pull/396)

## 背景

開發者要文章編輯器有一個工具幫文字上底色，看過 demo 後要文章和便利貼一起做。底色要和字色一樣存成 markdown 不會掉，同一段字要能同時有字色和底色，也要和既有的「畫線」分得開。

## 決定與做法

- 寫成 `=={yellow}文字==`，格式在 `shared/src/text-background.ts` 的 `BACKGROUND_RE`；顏色只有黃、綠、藍、粉紅、紫、灰（`BACKGROUND_COLORS`），其他名稱與單獨的 `==` 不算標記、照原樣顯示。一個標記不能跨行。
  - 不沿用 `{{…|…}}`：字色的標記裡不能有 `}}`，兩個都用 `}}` 收尾就不能互相包住。用 `==` 收尾，字色可以在底色裡面（編輯器寫出來的是這種：`=={yellow}{{red|字}}==`），也可以在外面（`{{red|=={yellow}字==}}`，讀得懂）。
  - 和其他 markdown app 的 `==螢光==` 接近，匯出時寫成 `==字==`（`server/src/domain/export.ts`），Obsidian 會當成螢光。
- 編輯器裡是 `textBackground` mark（`web/src/cards/text-background-mark.ts`），優先序比字色高，寫出來在字色外面；有底色的字裡打的 `==` 與結尾的 `=` 變成全形，免得提早收掉標記（和字色的 `}}` 一樣）。提及寫在底色裡會移到旁邊（和字色一樣，序列化器不能在 node 外面寫 mark）。
- 閱讀時是 `<span class="tb tb-yellow">`，顏色是 `styles.css` 的 `--tb-*` token；底色蓋滿整行字，畫線是字的下半段，看得出不同。
- 文章：工具列在字色「A」右邊加「文字底色」，選 6 色或「無底色」。便利貼：顏色條在字色後面加一條分隔線和 6 個方形的底色加「無底色」（`TextColorBar.tsx`）；便利貼的純文字用 `styledRuns`（`shared/src/text-color.ts`）讀字色與底色。
- 搜尋、卡片牆、純文字都經過 `colorsAsText`，一起拿掉底色標記；翻譯把標記換成 placeholder；網頁剪輯把文章裡的 `=={` 寫成 `=\={`，不會變成底色。
