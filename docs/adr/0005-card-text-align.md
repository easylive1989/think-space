# 0005. 卡片的文字對齊存在 customData

- 狀態：採用
- 日期：2026-10-29
- 相關：設計文件 [2026-10-29-card-text-align-design.md](../superpowers/specs/2026-10-29-card-text-align-design.md)（[#25](https://github.com/easylive1989/think-space/pull/25)，2026-10-29）

## 背景

卡片需要整張的左右、上下對齊。

## 決定與做法

- 卡片的文字對齊（整張卡）存在 `customData.textAlign`（`left`、`center`、`right`）與 `customData.verticalAlign`（`top`、`middle`、`bottom`），等於預設值時不存；預設是左上（`shared/src/elements.ts` 的 `defaultCardAlign`）。設計見 [docs/superpowers/specs/2026-10-29-card-text-align-design.md](../superpowers/specs/2026-10-29-card-text-align-design.md)。
