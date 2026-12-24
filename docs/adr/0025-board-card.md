# 0025. 白板卡：把白板放進白板

- 狀態：採用
- 日期：2026-11-07
- 相關：設計文件 [2026-11-07-board-card-design.md](../superpowers/specs/2026-11-07-board-card-design.md)（[#122](https://github.com/easylive1989/think-space/pull/122)，2026-11-07）

## 背景

白板之間要能互相引用。

## 決定與做法

**白板卡（2026-11-07）：**
- 把另一個白板放進白板：元素 kind `board`（`embeddable`，link `thinkspace://card/<id>`），`customData` 是 `{ kind: "board", space: <白板 id> }`，`text` 是沒有名稱的提及 `[[<白板 id>|]]`，所以那個白板的「被提到」列出它（名稱「白板卡」）。**卡片只記 id**：名稱與封面在畫的時候用 `lookup` 查（`SpaceTargetSummary.coverFileId`），改名、換封面不改寫卡片。伺服器存檔時用 `domain/board-card.ts` 的 `planBoardCards` 把內容蓋成只有那個 id（指到自己或沒有 id 的當衝突擋掉）；不進搜尋索引、不能共用、不能打字。
- 畫布：`canvas/BoardCardView.tsx`（封面＋名稱，點名稱打開；已刪除寫「已刪除的白板」，看不到的與不存在的一樣寫「找不到這個白板」）。入口是白板裡全域搜尋的白板那一列「加到這個白板」（這個畫布已有就「已在此白板」，只在畫面上擋）。卡片牆不列（2026-11-07 依開發者的要求）；`think read` 列成 `{ kind: "board", space }`。
- 訪客：什麼都看不到（`lookup` 對訪客是 401）。e2e：`npm run e2e -w web -- board-card`，隱私在 `privacy`、效能在 `perf`（500 元素裡 20 張白板卡）。設計見 [docs/superpowers/specs/2026-11-07-board-card-design.md](../superpowers/specs/2026-11-07-board-card-design.md)。
