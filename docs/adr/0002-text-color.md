# 0002. 部分文字變色的寫法

- 狀態：採用
- 日期：2026-10-28
- 相關：設計文件 [2026-10-27-text-color-design.md](../superpowers/specs/2026-10-27-text-color-design.md)（[#12](https://github.com/easylive1989/think-space/pull/12)，2026-10-28）

## 背景

便利貼與文章需要把一部分的字標上顏色，而且要存成 markdown 不會掉的寫法。

## 決定與做法

- 部分文字變色寫成 `{{red|文字}}`（文章的表格裡 `{{red\|文字}}`），格式定義在 `shared/src/text-color.ts` 的 `COLOR_RE`，便利貼和文章都支援。選單（文章工具列、便利貼的顏色條）只給紅橙黃綠藍靛紫與預設的黑（`PICKER_TEXT_COLORS`，2026-11-22 依開發者的要求，太多相近的顏色）；以前的 `teal`、`pink`、`brown`、`gray` 照樣認得、照樣畫。
