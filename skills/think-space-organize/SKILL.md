---
name: think-space-organize
description: Understand a whole Think Space space and reorganise it with the `think` CLI — group cards into named frames, add arrows for relationships, lay things out without overlap, or build a new structured space from a list (e.g. test cases, chapters, concepts). Use when the user asks to 整理、分類、歸納、排版 a Think Space space, or to turn a list into an organised board.
---

# 整理一個 space

## 1. 讀懂

`think read <space> --full`。弄清楚有哪些主題、哪些卡片已經互相提及（`mentions`）或有箭頭（`from`/`to`）、哪些已經在框裡。

有 `shared` 的是共用卡片（同一張卡也在別的 space）：移動、改大小、放進框只影響這個 space，可以照常整理；改文字或顏色會連別的 space 一起改，要先問使用者。

## 2. 先提方案，再動手

改動既有內容前，先用幾句話告訴使用者你打算怎麼分類、哪些卡片要移到哪裡、要新增哪些框或箭頭，等使用者同意。全新的 space 或只是新增內容時，可以直接做。

## 3. 版面

- 每個分類一個框（`frame`）。框的名稱就是分類名稱，框之間留 80 以上的間距。
- 框內：內距 40，上方另留 40 給框名。卡片排成格狀，卡片之間留 40。
  - 便利貼 200×200，一列 3～5 張。
- 框的大小要剛好包住它的卡片：寬 = 40 + 欄數 ×（卡寬 + 40），高 = 80 + 列數 ×（卡高 + 40）。
- 框由左到右、或由上到下排列。順序有意義時（例如章節），用箭頭從前一個框的代表卡片連到下一個。
- 新內容放在既有 `bounds` 的右邊或下方，不要壓到使用者原本的東西。
- 新增的內容優先用 Excalidraw 的原生元件（圖形加 `label`、獨立文字、線、箭頭）與素材庫的元件（`think library`）；便利貼只給非常重要的概念。使用者原本的便利貼照常整理，不要換掉。

## 4. 一次寫入

把整個方案寫成 `think apply` 的 JSON。新元素用 `ref` 互相引用（框先建立，卡片的 `"frame"` 填框的 ref，箭頭的 `"from"`、`"to"` 填卡片的 ref 或既有 id）。移動既有卡片用 `{"op":"update","id":"<id>","x":...,"y":...,"frame":"<框 ref>"}`。

```
think apply <space> /tmp/plan.json
```

遇到 exit code 3（衝突）就重新讀取、調整方案、再寫一次。

## 5. 回報

說明分了哪些類、各有幾張卡、新增了哪些箭頭，附上 space 網址，請使用者在瀏覽器確認。
