# 卡片文字部分變色：設計

日期：2026-10-27。使用者選擇的方向：只支援**便利貼和文字卡**，用**固定色盤**。Excalidraw 原生文字（手寫字）不在範圍內，因為它的文字元素整段只能一個顏色。

## 1. 使用者看到的行為

- 編輯便利貼或文字卡時，選取一段文字，卡片上方的工具列出現色點：**紅、藍、綠、橘、紫**，再加一個「預設」（去掉顏色）。點一下就套用到選取的文字。
- 沒選文字時色點是停用的；在已上色的文字裡再選別的顏色會直接換色。
- 非編輯中的卡片照樣只顯示靜態 HTML，上色的文字以 `<span class="tc tc-red">` 呈現。
- 訪客看到的顏色與擁有者相同；顏色不帶任何資料，不涉及隱私。
- 搜尋「股票市場」照樣找得到上色過的文字；搜尋結果片段不顯示標記，也不顯示顏色。

## 2. 格式

在 `ElementRecord.text` 裡寫成：

```
{{red|股票市場}}表現不佳
```

- 和提及 `[[id|文字]]` 同一種形狀，好記。
- 顏色名只能是 `red`、`blue`、`green`、`orange`、`purple`。其他名稱（例如 `{{foo|x}}`）不是標記，原樣顯示，所以一般文字裡的 `{{` 不會被誤吃。
- 定義只有一個地方：`shared/src/text-color.ts` 的 `COLOR_RE` 與 `TEXT_COLORS`，和 `MENTION_RE` 一樣，畫布、伺服器、CLI 共用。
- 內容可以包含提及與（文字卡的）markdown 粗體、斜體等行內格式，例如 `{{red|**很重要** 見 [[abc|第三章]]}}`。不跨行、不巢狀（不能在紅字裡再放藍字）。
- 在 markdown 表格裡寫成 `{{red\|…}}`（同提及的 `\|`），否則 `|` 會切斷儲存格。
- 內容若出現 `}}`，存檔時改成全形 `｝｝`，避免提早結束（同 `safeMentionLabel` 的做法）。
- 不採用 HTML `<span style>`：DOMPurify 要放行 style、Notion 裡更難讀，CLI 和 AI 也較難寫對。

## 3. 各處的處理

| 地方 | 做法 |
|---|---|
| 便利貼顯示 `renderSticky` | 先依 `COLOR_RE` 切段，每段內再處理提及與跳脫，轉成 `<span class="tc tc-red">` |
| 文字卡顯示 `renderMarkdown` | 給 `marked` 加一個行內 extension 解析 `{{color\|…}}`，內容繼續當行內 markdown 解析 |
| 文字卡編輯器（TipTap） | 新增 mark `textColor`（屬性 `color`），用 `markdownTokenizer` / `renderMarkdown` 讀寫 `{{color\|…}}`；工具列按鈕呼叫 `setMark` / `unsetMark` |
| 便利貼編輯器（textarea） | 純文字框無法顯示顏色，所以用**和文字卡相同的 TipTap**（只開 textColor 與 mentionLink、Enter 換行），存回純文字＋標記。這是本功能最大的一塊，見第 5 節 |
| 搜尋索引 `indexText` | 先去掉標記只留內容，再正規化 |
| 搜尋片段、提及摘要、關聯面板等顯示純文字的地方 | 新的共用函式 `plainText(text)` = 去掉顏色標記＋ `mentionsAsNames` |
| Notion | 不改。照樣存在 `Text` 純文字屬性裡，Notion 上看得到 `{{red|…}}`；從 Notion 重建時顏色完整還原 |
| think CLI / skills | 不需改程式；`docs/cli.md` 與 `skills/think-space-markdown` 補一行語法說明 |

## 4. 顏色

白底上對比 ≥ 4.5（內文標準）；五種便利貼底色上 ≥ 3（大字標準）。淺藍便利貼 `#a0c4ff` 最暗，要在上面也到 4.5，所有顏色都得深到發黑，所以放寬。

| 名稱 | 色碼 |
|---|---|
| red | `#c81e1e` |
| blue | `#1d4ed8` |
| green | `#166534` |
| orange | `#b3400c` |
| purple | `#7e22ce` |

色碼定義在 `web/src/cards/text-colors.ts` 的 `TEXT_COLOR_HEX`，`styles.css` 的 `.card .tc-<名稱>` 用同樣的值；單元測試檢查兩邊一致與對比。

## 5. 便利貼編輯器改用 TipTap 的影響

- 好處：選字上色時立即看到顏色，兩種卡的工具列行為一致。
- 風險：便利貼目前是 textarea，打字延遲最低。TipTap 文字卡已通過「打字 ≤ 50ms」量測，便利貼內容更短，預期沒問題，仍用 `npm run e2e -w web -- perf` 驗證。
- 便利貼是純文字：設定 TipTap 只允許段落、硬換行、`textColor`、`mentionLink`，序列化時段落以 `\n` 連接，**不**輸出 markdown 跳脫（`*`、`#` 等原樣保留）。用 round-trip 測試確保「打開再關閉、沒改任何字」存回來一字不差。
- 提及選單要從 textarea 版的 `MentionMenu` 改用文字卡的 `mentionSuggest`。

若這一步的風險太高，可以退一步：便利貼維持 textarea，只在顯示時上色，編輯時看到 `{{red|…}}` 原文（工具列按鈕仍可幫忙插入標記）。

## 6. 測試

- shared：`COLOR_RE` 解析、不認得的顏色名不算、`plainText`、`}}` 轉全形。
- web：`renderSticky` / `renderMarkdown` 的輸出（含提及在色段內、跳脫、DOMPurify 保留 class）；TipTap 的 markdown round-trip；便利貼純文字 round-trip。
- server：`indexText` 去掉標記後可搜到；搜尋片段不含標記。
- e2e：選字 → 點紅色 → 關閉編輯 → 靜態顯示為紅字 → 重新整理後仍是紅字；perf 情境照常通過。

## 7. 不做

- Excalidraw 原生文字、框、箭頭的部分變色。
- 任意色碼、底色（螢光筆）、字體大小分段。
- 在 Notion 裡顯示成真正的彩色文字（之後若要，可在同步時把標記轉成 rich_text 的 `annotations.color`，但重建時要能轉回來）。

## 8. 追加：矩形與圓形的框卡（使用者 2026-10-27 追加）

使用者想要「自己畫、可以文字分段變色的矩形與圓形」。方向（使用者未另外指定，先照這個做）：工具列選矩形或圓形後，在畫布上**拖曳畫出大小**，外框是**手繪風**。

### 8.1 資料

- 框卡就是**便利貼**（`kind: "sticky"`），多一個 `customData.shape`：`"rectangle"` 或 `"ellipse"`。文字、提及、變色、搜尋、Notion、CLI 全部沿用便利貼，不用新的元素類型，伺服器與 Notion 不用改。
- 元素本身（Excalidraw 的 embeddable）的 `strokeColor`、`backgroundColor` 永遠是 `transparent`，畫布不另外畫框；外框由卡片自己畫。Excalidraw 會把 `backgroundColor` 畫成方塊墊在卡片後面，所以框卡的底色另存在 `customData.fill`，只填在外框裡。色點沿用便利貼的，另加「透明」。
- `shared/src/elements.ts` 的 `buildCard` 加 `shape` 參數；CLI 的 `think add sticky` 加 `--shape rectangle|ellipse`。

### 8.2 外觀

- `CardView` 對有 `shape` 的便利貼畫一個 SVG 外框：用 roughjs（Excalidraw 本身就用它，已在依賴中）依卡片寬高產生手繪的圓角矩形或橢圓，筆畫粗細和 Excalidraw 預設相近；`seed` 由元素 id 算出，所以每次畫出來都一樣。
- 文字置中（水平、垂直），圓形內距較大，讓字落在橢圓裡。字型維持系統字體（同便利貼，效能考量）。
- SVG 只在寬高、形狀或底色改變時重算；平移與縮放不會重算。

### 8.3 畫出框卡

- 新增卡片的那排按鈕加「畫矩形框」「畫圓形框」。按下後畫布上出現一層透明覆蓋（十字游標），按住拖曳時顯示虛線預覽，放開就在那個範圍建立框卡並直接進入編輯。
- 只點一下沒拖曳：放一個預設大小（240 × 140）的框卡。太小（任一邊 < 40）時補到 40。
- Esc 或再按一次同一個按鈕取消。觸控也一樣（pointer events）。

### 8.4 測試

- shared：`buildCard` 帶 `shape`。web：`cardData`/`toInput` 保留 `shape`；`CardView` 對框卡畫出 SVG 外框、不畫便利貼底色；外框路徑同一個 id 每次相同。
- e2e：按「畫圓形框」拖曳 → 出現框卡且在編輯中 → 打字、選字變色 → 存到伺服器的 `customData.shape` 與文字正確 → 重新整理後外框與顏色仍在。

## 9. 實作時的發現與調整

- 文字卡編輯器（TipTap）只把顏色加在文字上：寫在色段裡的提及，編輯一次後會移到色段旁邊（`{{blue|見 [[id|x]]}}` → `{{blue|見}} [[id|x]]`）。畫面上看起來一樣，因為提及本來就用連結色；之後不再變動。
- 便利貼改用 TipTap 後，從選單選提及會在後面補一個空格（和文字卡一致）。
- 順便修好兩個舊問題：在文字卡裡按 Esc 不會關閉編輯（ProseMirror 會把每個 Esc 標成已處理）；中文字後面直接打 `[[` 不會出現提及選單（TipTap 預設要求前面有空格）。
- 上色文字裡的 `}}`，以及色段最後一個 `}`，都換成全形（便利貼存檔時、文字卡在編輯器裡），避免色段提早結束；提及的顯示文字裡的 `}}` 也換成全形。
- 打開卡片又關掉、沒有改任何字時，一律存回原本的文字，不會因為編輯器的寫法（例如 `{{red|a}}{{red|b}}` 合併成 `{{red|ab}}`）而產生寫入。
- 便利貼支援 Shift+Enter 與貼上的 `<br>` 換行，都存成 `\n`。
- 已知限制：文字卡裡「整段只有一個提及」的色段，在**改過其他字**後會變成沒有色段的提及；畫面不變（提及本來就是連結色）。
- 工具列多了兩個按鈕，1280px 寬時 Excalidraw 的工具列會被推左約 50px，所以 space 名稱的最大寬度少了 52px（長名稱照樣用省略號）。
