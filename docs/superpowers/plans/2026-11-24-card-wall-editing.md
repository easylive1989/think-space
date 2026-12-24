# 卡片頁的編輯與刪除：實作計畫

設計見 [../specs/2026-11-24-card-wall-editing-design.md](../specs/2026-11-24-card-wall-editing-design.md)。

1. 伺服器（TDD）：`SpaceDraft.update` 收嵌入的 `url`；`CanvasService.editCard`、`removeCard`；`WallCard` 帶 `elementId`、`version`，`CardWall.get`；`PATCH`／`DELETE /api/cards/<id>`；單元測試與 http 測試。
2. 卡片頁：⋯ 選單、`CardEditDialog`（便利貼、嵌入）、畫線的編輯對話框（`HighlightForm`）、刪除確認；api client。
3. 白板：`HighlightDialog` 拿掉 `edit`、⋯ 選單；`CardSettings` 的畫線只剩「打開出處」。
4. e2e：`cards` 情境的 1–12，`privacy` 加 13；跑全部測試。
5. CLAUDE.md。
