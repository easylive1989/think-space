# 0013. 拿掉文字卡（kind markdown）

- 狀態：已移除（2026-11-01）
- 日期：2026-11-01
- 相關：設計文件 [2026-11-01-remove-text-cards-design.md](../superpowers/specs/2026-11-01-remove-text-cards-design.md)（[`c3587720`](https://github.com/easylive1989/think-space/commit/c3587720)，2026-11-01）

## 背景

文字卡和便利貼重疊，長的 markdown 改存成文件裡的筆記。

## 決定與做法

- **文字卡（kind `markdown`）2026-11-01 拿掉了**：畫布、CLI 都不能新增，API 收到 `kind: "markdown"` 回 400（可寫入的是 `WRITABLE_ELEMENT_KINDS`）。伺服器每次開資料庫把剩下的文字卡轉成便利貼（`db/schema.ts` 的 `turnTextCardsIntoStickies`，文字原樣、版本 +1），畫布讀到 `customData.kind: "markdown"` 也當便利貼。這段是暫時的，記在 `docs/backlog.md`。長的 markdown 改存成閱讀區的筆記。設計見 [docs/superpowers/specs/2026-11-01-remove-text-cards-design.md](../superpowers/specs/2026-11-01-remove-text-cards-design.md)。
