# 伺服器分出業務層（DDD）設計

日期：2026-10-29　狀態：已實作（Task 1–6）

## 目標

讓 `server/` 的程式碼看得出 DDD 的分層：**領域模型（aggregate、value object、domain policy）→ 應用服務（use case）→ repository 介面**，基礎設施（SQLite、Notion、Hono）在最外層。

不變的事：
- 對外行為（所有 API 的回應、狀態碼、隱私規則）完全不變，現有的 HTTP 測試與 e2e 一行都不改就要過。
- 效能不變：SQL 查詢保持同樣的數量與寫法，一次寫入仍是**一個** better-sqlite3 transaction。
- 資料庫 schema、Notion 同步格式不變。
- 前端、CLI 不動（這次只做伺服器）。

## 實作後與提案不同的地方

- `notion/`、`search/`、`files/` 留在原地；`store/` 剩下的 `sync-store`、`relations`、`element-index`、`links-writer` 搬到 `infrastructure/sqlite/`，`store/` 目錄已不存在。
- 舊的 `Store`／`FlashcardStore` 介面拿掉；原本的 `store-*.test.ts` 改呼叫應用服務，搬到 `test/application/`。
- 讀取端：閃卡的佇列與摘要走 `FlashcardReads`（介面在 application，SQL 在 infrastructure），排序規則是 `domain/study-queue.ts` 的純函式；提及查詢沿用 `relations`，改呼叫 `canSeeSpace` 與 `mention-policy`。
- 訪客的畫布由 `CanvasService.open` 遮蔽提及標籤，不再寫在 route 裡。

## 原本的問題

業務規則散在兩個地方，和 SQL 混在一起：

| 規則 | 現在在哪 |
|---|---|
| 元素寫入的版本檢查、`atomic` 整批不寫 | `store/sqlite-store.ts` 的 `saveElements`，和 SQL 交錯 |
| 只改 group 不 bump revision、不改 `updatedAt` | `sqlite-store.ts` 的 `updateSpace` |
| 刪 space 連帶刪元素與閃卡 | `sqlite-store.ts` 的 `deleteSpace` |
| 閃卡版本檢查、評分（FSRS）、復原只能復原最後一次 | `store/flashcard-store.ts` |
| 隱藏 space 對訪客回應成「不存在」 | 每個 route 自己寫 `!space.isPublic && !owner` |
| 訪客看不到隱藏目標的提及標籤 | `store/relations.ts` 的 `redact` |
| 每次寫入都排進同步佇列（outbox） | 每個 store 方法自己 `enqueue.run` |

## 新的目錄

```
server/src/
  domain/                    純 TypeScript，不 import SQLite、Hono、Notion
    viewer.ts                Viewer（owner / visitor）與「看得到嗎」的隱私政策
    space.ts                 Space aggregate：改名、公開、封面、移 group；決定要不要 bump revision
    space-group.ts           SpaceGroup aggregate
    canvas.ts                Canvas（一個 space 的元素集合）：版本檢查、atomic、算出要寫哪些
    flashcard.ts             Flashcard aggregate：編輯、評分、復原，版本檢查
    mention-policy.ts        提及標籤的隱私遮蔽（從 relations.ts 搬出來的純函式）
    errors.ts                DomainError（取代 StoreError）
    repositories.ts          repository 介面（領域層定義，基礎設施實作）
  application/               use case：一個方法 = 一個使用者動作
    space-service.ts         listSpaces / createSpace / updateSpace / deleteSpace
    canvas-service.ts        openCanvas / saveElements / getRevision / mentionedBy
    group-service.ts
    flashcard-service.ts     create / edit / delete / review / undo / queue / summary
    unit-of-work.ts          介面：transaction(fn)
  infrastructure/
    sqlite/                  repository 實作（現在 store/ 裡的 SQL 搬過來）、outbox、unit of work
    notion/                  現在的 notion/（不改內容，只搬位置或留原地）
  http/                      只剩：解析輸入 → 呼叫 use case → 把結果轉成 HTTP
```

## 幾個關鍵設計

**1. Aggregate 是純資料＋規則，不碰資料庫。** 例如：

```ts
// domain/space.ts
export function applySpacePatch(space: Space, patch: SpacePatch, now: number):
  { space: Space; changesCanvas: boolean } { ... }   // changesCanvas=false → 不 bump revision、不改 updatedAt

// domain/canvas.ts
export function planSave(existing: Map<string, ElementVersion>, batch: SaveBatch, spaceId: string): SavePlan
// 回傳：要寫的 upsert（含新版本號）、要刪的、衝突清單；atomic 有衝突時 plan 是空的
```

這些都能用一般單元測試直接測，不需要資料庫。

**2. Repository 介面在 domain，實作在 infrastructure。** 例如 `SpaceRepository.get / save / softDelete`、`ElementRepository.versionsOf(ids) / upsert / softDelete`。repository 的 `save` 同時把實體排進 outbox：「存起來就一定會同步到 Notion」是持久化的保證，放在 repository 裡最不會漏。

**3. 應用服務負責 transaction 與流程。**

```ts
// application/canvas-service.ts
saveElements(viewer, spaceId, batch) {
  return this.uow.transaction(() => {
    const space = this.spaces.get(spaceId);
    if (!space) throw new DomainError("space_not_found");
    const plan = planSave(this.elements.versionsOf(ids), batch, spaceId);   // 業務規則
    this.elements.apply(plan, now);                                          // 寫入＋索引＋outbox
    if (plan.changed) this.spaces.bumpRevision(spaceId);
    return plan.result(now, this.spaces.revision(spaceId));
  });
}
```

`uow.transaction` 就是 `db.transaction`，所以整批仍是一個 SQLite transaction，失敗就全部回滾。

**4. 隱私政策集中在 domain/viewer.ts。** `canSee(viewer, space)` 一個地方定義；應用服務回傳 `undefined` 就代表「不存在或看不到」，route 一律回同一個 404。訪客永遠拿不到「隱藏」和「不存在」的差別，這條規則從此只有一份。

**5. 讀取不硬套 aggregate。** 搜尋、提及查詢、閃卡今天的佇列都是跨表的讀取，照 CQRS 的精神留成「query service」（`application/queries/`），SQL 不改，只把隱私判斷改呼叫 domain 的政策。這樣效能不會因為 DDD 而變差。

## 測試策略

- 現有 `test/http-*.test.ts`、e2e（含 perf、privacy）**不改**，是這次重構的安全網。
- 新增 `test/domain/*.test.ts`：純函式的單元測試（TDD：先寫、看它失敗、再搬規則過來）。
- 現有 `test/store-*.test.ts` 改成測應用服務（同樣的情境，改呼叫 use case）。

## 拆成的 Task（一次做一個）

1. **骨架＋Space**：建 `domain/`、`application/`、`infrastructure/sqlite/`，`Space` aggregate、`SpaceRepository`、`SpaceService`、unit of work；space routes 改用它。
2. **Canvas（元素寫入）**：`planSave` 版本檢查與 atomic、`ElementRepository`、`CanvasService`；element routes 改用它。
3. **SpaceGroup**：aggregate、repository、service。
4. **Flashcard**：aggregate（評分、復原、版本檢查）、repository、service；佇列與摘要做成 query service。
5. **隱私政策集中**：`viewer.ts`、`mention-policy.ts`，relations 與搜尋改用它。
6. **收尾**：刪掉舊的 `Store`／`FlashcardStore`、更新 CLAUDE.md／AGENTS.md 的架構說明、整個分支跑 perf 與 privacy e2e、請獨立 reviewer 審。

每個 Task 結束時：`npm test`、typecheck、相關 e2e 都綠燈。全部做完開一個 PR，合併到 `main` 前先問 Paul。
