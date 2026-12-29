# 0003. 白板清單與分組（space group）

- 狀態：採用
- 日期：2026-10-28
- 相關：設計文件 [2026-10-28-space-groups-design.md](../superpowers/specs/2026-10-28-space-groups-design.md)（[#17](https://github.com/easylive1989/think-space/pull/17)，2026-10-28）

## 背景

白板多了之後需要在首頁分區；之後首頁改成收件匣，白板清單搬到 `/spaces`。

## 決定與做法

**Space group：**
- 網站從收件匣開始（2026-11-27 依開發者的要求，拿掉最近觀看；2026-11-18 到 11-26 是最近觀看（已移除，見下方）；2026-11-15 到 11-17 是統計（已移除）；2026-11-06 到 11-14 是每日新聞看板）：擁有者打開 `/` 轉到 `/inbox`（`App.tsx` 的 `HomePage`，`replace`），白板清單在 `/spaces`（導覽列的「白板」、畫布的 ←）；訪客的 `/` 照舊是 `VisitorLanding`、不打 API。擁有者的 logo（ribbon、手機 header）連到 `/`（也就是收件匣，選取的是導覽列的「收件匣」，logo 自己不標）；導覽列（桌機 ribbon、手機分頁列）沒有「新聞」了（2026-11-18，見下方「HTML 文章」）。下面說的「首頁」就是 `/spaces` 的白板清單。
- 首頁上的分區：每個 space 最多在一個 group（`spaces.group_id`），group 不能巢狀。group 存在 `space_groups`。
- 只有擁有者看得到首頁與 group（訪客的 `GET /api/groups` 是 401，開畫布拿到的 space 也不帶 `groupId`；2026-12-29 起沒有訪客的分支，見 [0129](0129-no-visitor-branches.md)）。只改 space 的 group 不更新 `updatedAt`、不 bump `revision`。
- 首頁分段邏輯在 `web/src/pages/shelf-sections.ts`；桌機可把 space 拖到別的分段改 group。
- 白板清單的卡片（2026-11-09 依開發者的要求，不再像書，和書庫分開）：橫的「白板縮圖」卡（`SpacesPage.tsx` 的 `SpaceRow`、`styles.css` 的 `.board-*`）：上面 16:10 是點點格線的白板，有封面就放封面，沒有就畫幾張由 id 決定的便利貼（`pages/board-thumb.ts` 的 `boardNotes`，只是裝飾，不是畫布內容）；下面是名稱與「N 分鐘前更新」，⋯ 在右上角。手機一排兩張。書庫照舊用 `.book-cover`。
- 封面下的「N 分鐘前更新」用 `editedAt`：space 本身或畫布上任何元素最後一次寫入或刪除的時間（只有 `GET /api/spaces` 帶，`domain/space.ts` 的 `listedSpace`）；`updatedAt` 仍只代表名稱、封面。首頁最上面原本有「最近」一排（space、文章、書與收件匣），2026-10-31 依開發者的要求拿掉了，首頁只讀 space 與 group。
