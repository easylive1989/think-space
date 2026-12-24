---
name: think-space-svg
description: Draw a diagram as SVG and put it into a Think Space space as a captioned image with the `think` CLI. Use when the user asks you to 畫圖、畫流程圖、畫概念圖、畫示意圖 and put it on a Think Space board, or to add an SVG/PNG image to a space.
---

# 把 SVG 圖放進 Think Space

先照 `think-space` skill 的規則讀 space（`think read <space>`），找好空位。

## 畫 SVG

- 寫成檔案（例如 `/tmp/diagram.svg`），根元素要有 `xmlns="http://www.w3.org/2000/svg"`、明確的 `width`、`height`（例如 800×500）與相同比例的 `viewBox`。
- 一定要畫背景：第一個元素放 `<rect width="100%" height="100%" fill="#ffffff"/>`。圖會轉成點陣圖，透明的地方在畫布上不好看。
- 文字用 `font-family="sans-serif"`：伺服器用 Noto Sans CJK 繪製，繁中、簡中、英文、數字都正常。不要用網路字型。
- 不要引用外部圖片或網址（不會被載入）。圖會轉成點陣圖，之後不能在畫布上逐一編輯線條。
- 字不要太小：在 800 寬的圖上，內文至少 18px，標題 28px 以上。

## 放進 space

```
think add image <space> --file /tmp/diagram.svg --title "圖的標題" --x <x> --y <y>
```

- 一定要給 `--title`：標題可被搜尋、被 `[[id|...]]` 提及。
- 不給 `--width`/`--height` 時用圖的原尺寸，最長邊縮到 800。只給其中一個時會保持比例。
- 要放進框：加 `--frame <框 id>`，圖要完全在框裡。
- 要和既有卡片連起來：`think add arrow <space> --from <卡片 id> --to <圖的 id>`（圖的 id 在輸出的 `ids`）。

完成後回報圖的位置與 space 網址。
