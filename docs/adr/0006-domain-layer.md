# 0006. 伺服器用 DDD 分層

- 狀態：採用（隱私政策的部分由 [0129](0129-no-visitor-branches.md) 拿掉）
- 日期：2026-10-29
- 相關：設計文件 [2026-10-29-domain-layer-design.md](../superpowers/specs/2026-10-29-domain-layer-design.md)（[#27](https://github.com/easylive1989/think-space/pull/27)，2026-10-29）

## 背景

業務規則散在 route 與 SQL 裡，難測也難改，所以分成 domain、application、infrastructure。

## 決定與做法

**伺服器分層（DDD）：**
- `server/src/domain/`：純 TypeScript，不 import SQLite、Hono。aggregate（`space.ts`、`space-group.ts`、`canvas.ts`、`folder.ts`、`article.ts`、`feed.ts`、`book.ts`、`highlight.ts`、`highlight-card.ts`）、隱私政策（`viewer.ts` 的 `canSeeSpace`、`canSeeArticle`、`canSeeEbook`、`mention-policy.ts`）、repository 介面（`repositories.ts`）、`DomainError`。業務規則寫在這裡，用 `test/domain/` 的單元測試直接測。
- `server/src/application/`：use case（`SpaceService`、`CanvasService`、`GroupService`、`ReadingService`、`FeedService`、`BookService`、`HighlightService`），負責流程與 transaction（`UnitOfWork`），不寫 SQL。
- `server/src/infrastructure/sqlite/`：repository 實作、`relations`（提及查詢）。跨表的讀取（提及、搜尋）留在 SQL，只呼叫 domain 的隱私政策。
- `server/src/services.ts` 是組裝的地方；`http/` 只解析輸入、呼叫 use case、把結果轉成 HTTP。
- 設計見 [docs/superpowers/specs/2026-10-29-domain-layer-design.md](../superpowers/specs/2026-10-29-domain-layer-design.md)。
