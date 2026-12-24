# 0023. 文章的來源網址可以補上

- 狀態：採用
- 日期：2026-11-06

## 背景

從別處搬來的文章也要能記下來源。

## 決定與做法

- 來源網址（2026-11-06）：目錄樹的地球／文件 icon 只看 `source_url`。從別處搬來的文章可以補上：`PATCH /api/articles/<id>` 帶 `sourceUrl`（http(s)，去掉 `#`，`null` 拿掉；和音檔網址一樣不用 `base`、不 bump `version`、不改 `updatedAt`），別篇已經用了同一個網址回 409 `already_saved`（帶 `article: { id, title }`），什麼都不改；`think article update --source`／`--no-source`；畫面在文章工具列 ⋯ 的「來源網址…」（`reader/SourceDialog.tsx`）。e2e 在 `reader` 情境。
