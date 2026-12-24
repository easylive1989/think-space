# 在文章裡建立卡片（卡片可以不在任何白板）

2026-12-10，Paul 的要求：「我能讓文章也能建卡片嗎」。Paul 選了「卡片可以不在任何白板」，卡片頁不加「沒放進白板」的篩選，點卡片的提及一律在卡片頁打開。demo 與 e2e 案例 Paul 都確認過。

## 要做到的

1. 文章編輯器打 `[[` 加字，候選最後一列是「＋ 建立卡片「…」」（沒打字時沒有）。選了跳出小框：標題（填好打的字）、內文（可以留白）、「取消」「建立」；建立後在游標處插入 `[[<元素 id>|標題]]`。不用選白板。
2. 卡片可以不在任何白板：卡片頁「全部」列出它，灰字「沒放進白板」；⋯ 有「放進白板…」。卡片的「被提到」列出提到它的文章。
3. 放進白板後是同一張卡（共用）：之後在白板、卡片頁改字，提及與卡片頁都跟著變。
4. 點卡片（便利貼；嵌入 2026-12-10 起不是卡片）的提及、「被提到」、搜尋結果，一律在卡片頁打開那張卡（`/cards?card=<元素 id>`），不再跳到白板；卡上的「在白板：…」才打開白板。例外：在白板裡搜尋、或「資訊」面板的關聯指到**這個白板上**的卡片時，照舊在這裡選取它（`resultTarget`）。畫線、嵌入、心智圖等圖的節點、箭頭、白板本身照舊。

## 資料：每個帳號一個看不見的「卡片盒」

元素一定屬於一個 space（`elements.space_id NOT NULL`，共用卡片是各 space 一份、靠 `card_id` 連動）。不改這個模型：不在白板的卡片放在一個**看不見的 space**（卡片盒），`spaces.kind = 'cards'`（不用新的 migration；`SpaceKind` 不加它，網頁、CLI、connector 都不會拿到這個值）。

- 卡片盒第一次建立卡片時才建（`id` 是新的 uuid，名稱 `卡片`；一個帳號只有一個，`kind = 'cards'` 找）。
- 盒裡的元素是一般的便利貼（`buildSticky`，位置不重要，一張接一張往下排），`card_id` 一開始就設好（新的 uuid），所以放進白板就是現有的共用卡片：`POST /api/spaces/<id>/cards` 照舊。盒裡那份留著，所以從白板刪掉最後一份，卡片還在（文章的提及不會壞）。在白板上建的卡片照舊沒有盒裡那份。
- **卡片盒到處都看不見**：白板清單、分組、`[[` 的白板候選、搜尋的白板、垃圾桶、`GET /api/spaces/<id>`（404，和不存在一樣）、元素讀寫 API、匯出的白板、connector 的 `list_spaces`／`read_space`、CLI 的 `think spaces`、狀態統計、卡片牆的白板篩選、`placements`（共用卡片的副本清單）都不列。規則集中在 `domain/card-box.ts`（`isCardBox`）與 SQL 的 `kind IS NOT 'cards'`。
- 提及的摘要：盒裡的卡片 `spaceId` 是它在白板上的第一份；沒放進白板時是盒的 id，但畫面不用它（點了到卡片頁），地點寫「卡片」。

## API

- `POST /api/cards`（`{ title?, text }`，至少一個不是空的；標題照 `cleanCardTitle`）→ 201 `{ card: WallCard }`（`card.elementId` 就是提及用的 id）。只有擁有者，訪客同一個 401，只讀 token 403。試用版沒有（404，畫面沒有入口）。
- `GET /api/cards/<id>`：也收元素 id（卡片頁的 `?card=` 用）。
- 卡片牆的 `WallCard.placements` 不含盒；`placements` 是空的就是「沒放進白板」。編輯、刪除照舊（刪除也刪盒裡那份）。

## 畫面

- `MentionMenu` 多 `onCreateCard`（只有文章編輯器給，所以白板、問 AI 沒有這一列）。小框是 `reader/NewCardPop.tsx`（原生 `<dialog>`，Esc／取消什麼都不建，打的字留著）。
- 卡片頁：`?card=` 先讀那張卡，放在最上面並加藍框閃一下（`.wall-card.focused`），清單裡不重複；卡上的「在白板：名稱」連到 `/s/<space>?focus=<元素>`，沒有就「沒放進白板」。⋯ 多「放進白板…」：選一個自由白板（`ui/Menu` 或 `<dialog>` 清單），放好說「已放進『名稱』」。
- `summaryTarget`：便利貼 → `{ cardId }`，`targetHref` 是 `/cards?card=<id>`。白板裡便利貼上的提及也一樣。

## 匯出、CLI、connector

- 匯出：盒裡的卡片（沒放進白板的）寫成 `卡片/沒放進白板.md`（每張「標題、內文」），`data.json` 的元素照舊帶著（盒不在 `spaces`）。
- `lookup` 讀得到；connector 的 `read_space` 讀不到盒。

## 測試

- 單元：`domain/card-box.ts`、`POST /api/cards`（建立、空的 400、訪客 401、只讀 403）、盒不出現在白板清單／搜尋／`[[`／垃圾桶／`placements`／connector、刪最後一份白板上的副本卡片還在、`summaryTarget`。
- e2e：新情境 `article-new-card`（Paul 確認的 12 條），隱私在 `privacy`。
