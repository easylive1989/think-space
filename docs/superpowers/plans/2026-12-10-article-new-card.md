# 在文章裡建立卡片：實作計畫

設計見 [../specs/2026-12-10-article-new-card-design.md](../specs/2026-12-10-article-new-card-design.md)。每一步先寫會失敗的測試。

1. **卡片盒（server）**：`SpaceRepository` 的 `list`、`get` 不讀 `kind = 'cards'`；多 `cardBox()`、`addCardBox()`。`CanvasService` 的開與存分成內部的（收一個 `Space`）與公開的（`spaces.get`），`editCard`、`removeCard` 與新的 `createCard({ title, text })` 用內部的、找得到卡片盒。
2. **讀**：卡片牆的 `placements` 不含卡片盒、`get` 收元素 id；`relations` 的 `placements` 不含卡片盒，卡片盒裡的元素 `spaceName` 是空的；白板清單、搜尋的白板、`[[` 的白板、`lookup` 的 space、CLI 狀態不列卡片盒。
3. **API**：`POST /api/cards`（只有擁有者、只讀 token 403）。試用版不掛。
4. **匯出**：`卡片/沒放進白板.md` 與 `data.json` 的元素。
5. **網頁**：`summaryTarget` 的便利貼到 `/cards?card=`（白板裡搜尋與「資訊」的關聯指到這個白板上的照舊在這裡選取：`resultTarget`）；卡片頁的 `?card=`（放最上面、藍框）、「在白板：…」、「沒放進白板」、⋯「放進白板…」；文章編輯器 `[[` 的「＋ 建立卡片」與小框 `NewCardPop`。
6. **e2e**：`article-new-card`（12 條）、`privacy`；跑全部測試與 e2e；CLAUDE.md。
