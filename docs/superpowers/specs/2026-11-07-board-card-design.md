# 白板卡：設計

2026-11-07，依 Paul 的要求：在白板裡放另一個白板，當成一張卡。選的是「名稱＋封面」的白板卡，不畫另一個白板的縮圖（每張卡都要讀另一個白板的所有元素，守不住 500 元素 1 秒內打開）。

在這之前只能在便利貼裡寫 `[[白板]]` 當入口；這個做法照舊可用。

## 規則

- 新的元素 kind `board`（`ELEMENT_KINDS`、`WRITABLE_ELEMENT_KINDS` 加上；不叫 `space`，因為摘要的 `kind: "space"` 已經代表白板本身）。和卡片、嵌入一樣是 `embeddable`：link `thinkspace://card/<id>`，`customData` 是 `{ kind: "board", space: "<白板 id>" }`，`text` 是提及 `[[<白板 id>|]]`（標籤空白，名稱一律在畫的時候查）。建立用 `shared/src/elements.ts` 的 `buildBoardCard`，畫布與 CLI 共用。預設 220×180。
- **名稱與封面不存在卡片裡**，畫的時候用 `lookup`（和提及同一個 `mentionResolver`，一次批次查）拿白板的摘要，所以改名、換封面、改公開，下次畫就是新的，伺服器不用改寫任何卡片。`SpaceTargetSummary` 在 `kind: "space"` 時多帶 `coverFileId?`。
- 因為 `text` 是提及，`element_links` 照常記下來：被放進去的白板的「被提到」會列出這張卡（只有擁有者），名稱是「白板卡」（`elementLabel`）。白板卡本身不進搜尋索引（和畫線卡一樣，`element-index.ts` 清掉）：搜白板名稱找到的是白板本身，不重複列卡片。
- 伺服器存檔時把 `board` 的內容蓋成它該有的樣子：`text` 一律 `[[<customData.space>|]]`、`customData` 只留 `kind`、`space`（`domain/board-card.ts`），`space` 不是合法 id 的當衝突擋掉。不檢查那個白板在不在（不在就畫成「已刪除」）。
- 不能共用（`canShare` 不收），不能打字，雙擊沒有作用。可以移動、改大小、旋轉、放進框、刪除；複製貼上就是另一張指到同一個白板的白板卡（無害，不擋）。
- 不能把白板放進它自己（入口不提供；伺服器收到 `space` 等於所在白板的，當衝突擋掉）。

## 隱私

- 訪客開公開的 Y：Y 上指到 X 的白板卡，X 公開就有名稱、封面（`files.isPublic` 已經放行公開白板的封面），點了打開 `/s/X`；X 隱藏、刪除或根本不存在，`lookup` 一律是同一個 `private`，卡片畫成同一個「找不到這個白板」，不能點。
- 訪客拿到的元素裡只有 X 的 id（`customData.space` 與 `[[X|]]`），和便利貼裡提到隱藏白板一樣，id 本身分不出隱藏與不存在。
- 訪客的 `lookup` 只有公開白板才帶 `coverFileId`（看不到的本來就是 `private`）。

## 畫面

- 卡片（`canvas/BoardCardView.tsx`，和 `EmbedView` 一樣由畫布自己畫）：上面是封面（有圖就是圖的 `thumb`、lazy；沒有就是書架上同一個顏色的封面 `coverFor`），下面一行是白板 icon 加白板名稱。點名稱打開那個白板（和提及走同一條路，在閱讀時的白板面板裡就換成面板的白板）；封面和其他地方和嵌入一樣不吃滑鼠，拖曳照常移動。擁有者看到「已刪除的白板」（灰、不能點）；訪客看到的都是「找不到這個白板」。
- 入口：白板裡的全域搜尋，「白板」那一列加上「加到這個白板」（`SearchResults.tsx`；現在白板那列不顯示這個按鈕）。放在畫面中間、選取起來。這個白板裡已經有指到 X 的白板卡時，顯示「已在此白板」（只看這個畫布，不是伺服器的限制）。搜到的是目前這個白板本身時不顯示。
- 卡片牆（`/cards`）不列白板卡（2026-11-07 依 Paul 的要求拿掉，它不是要讀的卡片）；`think read` 列成 `kind: "board"`，帶 `space`。

## Notion

- 「Think Elements」的 `Kind` 多一個 `board`：新的資料庫建立時就有（選項來自 `ELEMENT_KINDS`），已經建好的資料庫由 Notion 在第一次寫入 `board` 時自己加上選項（`ensureProperties` 只補缺少的屬性、不改既有屬性的選項，和以前加 `quote` 一樣），所以不 bump `SCHEMA_VERSION`。元素的資料照常存，重建時還原（含被提到）。SQLite 不用 migration（kind 沒有 CHECK，白板 id 在 `data` 裡）。

## 效能

- 打開白板時，所有白板卡（和提及）的名稱一起在一次 `lookup` 查；封面用 `thumb`、`loading="lazy"`。perf 情境的 500 元素白板裡放 20 張白板卡，打開仍要 1 秒內。

## 不做

- 另一個白板的縮圖預覽。
- 白板 AI 放白板卡、CLI 專用的 `think board place`（CLI 可以用一般的新增元素寫 `kind: "board"`）。
- 伺服器端「一個白板只能放一張指到 X 的卡」。

## 測試

- 單元：`shared` 的 `buildBoardCard`；`test/domain/board-card.test.ts`（蓋內容、擋不合法的 id 與指到自己）；`http-elements`（存白板卡、`element_links`、不進搜尋）；`relations`（`lookup` 帶 `coverFileId`，訪客隱藏＝不存在）；`rebuild.test.ts`；`web` 的 `BoardCardView`（正常、已刪除、找不到）。
- e2e：新情境 `npm run e2e -w web -- board-card`：
  1. 擁有者在白板 Y 用搜尋把白板 X「加到這個白板」，卡片上有 X 的名稱與封面，點了打開 X。
  2. Y 已經有 X 的白板卡時，搜尋結果顯示「已在此白板」；搜到 Y 自己時沒有這個按鈕。
  3. X 改名、換封面後，重新打開 Y，卡片是新的名稱與封面。
  4. X 刪除後，Y 上的卡片顯示「已刪除的白板」，點了不會打開任何東西、畫布不會壞。
  5. X 的「被提到」列出 Y 的白板卡。
  6. 卡片牆不列白板卡；重新整理 Y 後卡片還在（存到伺服器）。
- `privacy` 情境加上：訪客開公開的 Y，指到隱藏的 X 與指到不存在的白板的兩張卡畫得完全一樣、`lookup` 回應一樣、拿不到 X 的名稱與封面；X 改公開後訪客看得到名稱與封面，點了打開 `/s/X`。
- `perf` 情境：500 元素的白板裡加 20 張白板卡，打開仍要 1 秒內。

（和一開始列給 Paul 的 e2e 比：「白板卡出現在搜尋結果」改成「X 的被提到列出這張卡」，因為搜 X 的名稱本來就找得到 X 本身；「不能重複加」只在搜尋的按鈕上，不是伺服器的限制。）
