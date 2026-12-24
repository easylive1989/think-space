---
name: think-space-markdown
description: Put markdown (a file you or the user wrote, notes, a summary) into Think Space with the `think` CLI — long text as a note in the reading area, short points as sticky notes in a space, creating a new space when needed. Use when the user asks to 把這份 markdown／筆記／摘要放到 Think Space、存成筆記、開一個新的 space 放進去.
---

# 把 markdown 放進 Think Space

Think Space 沒有文字卡了（2026-11-01 拿掉）。markdown 依長短放到兩個地方：

- **長的、要保留格式的**（標題、表格、清單、超過幾句話）：存成閱讀區的**筆記**，`think article create <標題> --file note.md [--folder <資料夾>]`。筆記的內文是 markdown，格式都保留；表格裡的提及與變色要自己寫成 `[[id\|文字]]`、`{{red\|文字}}`（`|` 要跳脫，不然會切開儲存格），CLI 不會轉換。
- **短的重點**：放到 space 裡。一般的重點用 Excalidraw 的原生元件（圖形加 `label`、獨立文字，用 `think apply`）或素材庫的元件（`think library`）；只有**非常重要**的概念（核心想法、要被搜尋到或提及的）才用**便利貼**（`think add sticky`），一張一個。便利貼是純文字：不要放 `#`、`**`、表格這些 markdown 符號，它們會照字顯示。

兩個都要時（例如讀書筆記）：全文存成筆記，再在 space 放幾張便利貼寫重點，其中一張提及那篇筆記 `[[文章 id|標題]]`，點了就打開。

先照 `think-space` skill 讀 space。目標 space 不存在時，先問清楚名稱，再 `think space create <名稱>`。

## 便利貼

- 預設 200×200；字多時加大（例如 `--width 300 --height 260`）。多張用 `think apply` 一次寫入，排成格狀；必要時先放一個框把它們包起來，再用箭頭表示順序或關係。
- 提及其他卡片：`[[元素 id|顯示文字]]`。id 從 `think read` 或 `think search` 取得。要提及 space，改用 `think spaces` 查到的 space id；要提及筆記，用 `think article create` 回傳的文章 id。
- 部分文字變色：`{{red|重點}}`，顏色用 `red`、`orange`、`yellow`、`green`、`blue`、`indigo`、`purple`（紅橙黃綠藍靛紫），不跨行、不巢狀。
- 引言（只有筆記）可以有顏色：引言第一行只寫 `[!NOTE]`（藍）、`[!TIP]`（綠）、`[!IMPORTANT]`（紫）、`[!WARNING]`（黃）、`[!CAUTION]`（紅），例如 `> [!TIP]` 換行 `> 內容`；沒有就是灰色。

## 範例

```
think article create "快思慢想 第一章" --file /tmp/ch1.md --folder "讀書筆記"
think add sticky "快思慢想" --text "系統一快、系統二慢，見 [[<文章 id>|第一章筆記]]" --x 1240 --y 0
```

完成後回報筆記與新便利貼的 id、space 網址。
