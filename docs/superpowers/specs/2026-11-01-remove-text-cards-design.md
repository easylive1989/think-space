# 拿掉文字卡（markdown 卡）

2026-11-01，Paul：「把文字卡拿掉（space 也拿掉，不需要文字卡的功能了）」。這是「卡片分頁」的 Task 1，先做完，卡片牆就不用處理文字卡。

## 目標

- 畫布上不能再新增文字卡；CLI 也不能。
- 正式站應該已經沒有文字卡，但不靠這一點：伺服器開資料庫時，把還留著的文字卡轉成便利貼（沒有就什麼都不做），**不掉資料**。
- 拿掉只為文字卡存在的程式（編輯器、渲染分支、標籤與搜尋摘要的 markdown 分支、測試、文件、skill）。

不在範圍：閱讀區的文章與筆記（也是 markdown、也用 TipTap），完全不動。

## 舊資料怎麼轉

`elements.kind = 'markdown'` 的列（含已刪除的，擋住舊的 undo）：

- `kind` 改成 `sticky`，`data.customData.kind` 改成 `sticky`，其他 `customData`（`fontSize`、`textAlign`、`verticalAlign`）照留。
- `text` **原樣保留**（`#`、`**`、表格的 `|` 會以純文字顯示；提及 `[[…]]`、`{{red|…}}` 照常可用）。不轉成純文字，因為轉換不可逆。
- `version + 1`、`updated_at` 現在時間、排進 outbox（推到 Notion，Notion 頁面的 Kind 變成 sticky）。
- 有用到的 space bump `revision`（開著的畫布會提示重新整理）；共用的卡 `card_id` 不變，各副本一起轉。底色（`backgroundColor`，文字卡是白色）照留，變成白色便利貼。
- 在 `db/schema.ts` 開資料庫時跑（和 `bringOverPassages` 同一個位置、同一個 transaction 方式），**每次開都跑**：所以從 Notion 重建（Kind 還是 markdown 的舊頁面）或回滾到舊版又寫了文字卡之後，再開一次也會轉。沒有文字卡時只是掃一次 elements（幾千列，幾毫秒）。從 Notion 重建時讀到的文字卡，重建一結束就轉換（`SyncStore.turnTextCardsIntoStickies`），轉好的排進 outbox 推回 Notion。
- 這是**暫時的程式**：正式站跑過一次、Notion 也同步完之後就刪掉（記在 `docs/backlog.md` 的「之後要刪的暫時程式」）。

## 擋住新的文字卡

- 畫布：工具列與「＋」選單拿掉「文字卡」；`element-mapping.ts` 讀到 `customData.kind === "markdown"` 一律當便利貼（舊分頁、快取裡的資料）。
- 伺服器：`validation.ts` 收到 `kind: "markdown"` 回 400（舊的分頁存檔會失敗、提示重新整理，不會默默變型）。`ELEMENT_KINDS` 保留 `"markdown"` 只給讀舊資料（Notion 重建、轉換）用，另外定義可寫入的 kinds。
- CLI：拿掉 `think add card`；`think apply` 的 `type: "card"` 回錯誤「文字卡已經拿掉了，改用 sticky，或用 think article create 寫成筆記」。`think update --text` 只認便利貼。

## 拿掉的程式

- `web/src/cards/MarkdownEditor.tsx`、`CardView` 的 markdown 分支、文字卡的 icon 與 toolbar 項目。`cards/markdown.ts` 文章檢視與編輯還在用，留著。
- 便利貼沒有網址連結（只有提及），所以 `styles.css` 讓訪客點卡片裡網址的規則（只有文字卡用得到）一起拿掉。
- `shared`：`CardKind` 只剩 `sticky`；`SHAREABLE_KINDS` 拿掉 markdown；`links.ts` 的 `firstLine` markdown 分支。
- `server/src/search/search.ts` 的 markdown snippet 分支、`elementLabel` 的 markdown 分支。`extractLinks`、`writeLinks` 的 `kind` 改成可省略，文章不再假裝是文字卡（`MENTION_RE` 本來就認得 `\|`）。
- 測試：改成用便利貼，或刪掉只測文字卡的。e2e（`canvas`、`mentions`、`visitor`、`text-color`、`privacy`、`perf`）裡的文字卡改成便利貼；perf 原本 10% 是長的文字卡，改成長的便利貼，量測條件寫進 CLAUDE.md。

## 文件與 skill

- `CLAUDE.md`、`AGENTS.md`、`docs/cli.md`、`skills/think-space`、`skills/think-space-organize` 拿掉文字卡。
- `skills/think-space-markdown`（把 markdown 放進 space 成為文字卡）：改成「長的 markdown 存成閱讀區的筆記（`think article create`），需要的話在 space 放便利貼提及它；短的重點拆成便利貼」。Paul 2026-11-01 同意。

## 測試（TDD）

- `server/test`：開一個有文字卡（含已刪除、共用的）的舊資料庫 → 都變成便利貼、版本 +1、outbox 有它們、space revision 變了、文字不變；再開一次什麼都不變。
- `validation`：`kind: "markdown"` 回 400。
- `web/test/element-mapping`：`customData.kind: "markdown"` 讀成便利貼。
- `cli/test`：`apply` 的 `type: "card"` 回錯誤；`add card` 不存在。
