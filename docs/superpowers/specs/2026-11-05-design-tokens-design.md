# 全站元件 design token

日期：2026-11-05　狀態：已實作

## 為什麼

`web/src/styles.css` 原本只有幾個顏色變數，其他值都寫死在各個元件裡：

- `<select>` 沒有全站樣式：設定頁（模型、Effort、語音轉文字模型）、搬移對話框、送到白板是瀏覽器原生的樣子，寬度跟著選項的字變，右邊對不齊；新增／編輯白板、管理訂閱、卡片牆各自寫一套（圓角 10、6、999，高度 42、約 22、約 30）。
- 控制項高度 30、33、36、40、42 混用；字級 15 種 px；圓角 11 種；淺灰將近 15 種。
- 「選到了」有四種樣子：原文／中文是深色底、播放速度是淡藍膠囊、卡片牆的 chip 是實心藍、電子書主題是藍框。

## Token（`styles.css` 最上面的 `:root`）

元件只用語意名稱，不寫色碼、px 字級或 px 圓角（`web/test/design-tokens.test.ts` 檢查）。舊的變數名（`--fg`、`--muted`、`--line`、`--line-strong`、`--accent`、`--accent-soft`、`--shadow`、`--shadow-pop`…）都保留，現在指向 token。

- **中性色**：`--gray-0/50/100/150/200/300/400/500/600/900`。**品牌藍**：`--blue-50/100/200/600/800`。
- **語意色**：`--bg`、`--surface`、`--bg-subtle`（淡底）、`--bg-hover`（滑過）、`--bg-pressed`（按下）、`--bg-selected`（選取中）、`--fg`、`--muted`、`--placeholder`、`--line`、`--line-strong`、`--line-hover`、`--accent`、`--accent-hover`、`--accent-soft`、`--danger`／`--danger-soft`／`--danger-line`、`--ok`／`--ok-soft`／`--ok-line`、`--warn`／`--warn-soft`。
- **字級**：`--text-xs 12`、`sm 13`、`md 14`（按鈕、欄位、選單）、`base 15`（內文）、`lg 17`、`xl 20`（對話框標題）、`2xl 26`（頁面標題）。例外：手機欄位 16px（iOS 放大）、文章標題 30／25、未讀數 10、迷你封面 11、翻頁箭頭 32。卡片與文章內文的 em 字級不動。
- **圓角**：`--radius-xs 4`、`sm 6`（選單項目、segmented 裡的按鈕）、`md 10`（按鈕、欄位、選單、小圖示按鈕）、`lg 12`（面板、選項卡、搜尋框）、`xl 16`（對話框）、`full`。原本 8、9 的併到 10。
- **陰影**：`--shadow-sm`、`--shadow`、`--shadow-pop`、`--focus-ring`。
- **控制項**：高度 `--control-h-sm 28`、`--control-h 34`、`--control-h-lg 40`（靠 `line-height: 20px` 加 padding 達到，不用 `min-height`，所以各元件自己的 padding 照樣有效）；`--chevron` 是下拉選單的 ⌄（CSS 裡的 data: SVG，CSP 不限制圖片）。

## 元件規則

- **按鈕**：預設 34px、14px 字；`primary`、`danger`（滑過淡紅底）、`ghost`、`link`；`.sm` 28、`.lg` 40。滑過一律灰底＋框線加深，按下再深一階。
- **欄位**：`input`、`select`、`textarea` 同一個外觀：框線、圓角 10、滑過框線加深、焦點藍框＋`--focus-ring`、停用淡灰底。這些規則包在 `:where()` 裡（specificity 0），元件自己的規則（無框的文章標題、搜尋對話框）一定蓋得過；無框的欄位焦點不加光暈。`.sm`、`.lg` 兩種尺寸；對話框裡的欄位是 42px、16px 字。
- **下拉選單**：`appearance: none`＋`--chevron`，太長的選項以 … 截斷；設定頁的下拉選單一律 260px、靠右（換行時也靠右）。卡片牆的白板篩選、管理訂閱的分組用 `.sm`。
- **radio、checkbox**：16px、`accent-color`。**檔案選擇**：`::file-selector-button` 畫成按鈕。
- **segmented**（`.segmented`：原文／中文、播放速度）：灰色底槽，選到的是白底＋`--shadow-sm`。
- **chip**（`button.chip`：卡片牆的種類）：膠囊，選到是淡藍底＋藍框＋藍字。
- **選單**（`.menu-list`）：項目滑過灰底。規則：滑過一律灰，選取中一律淡藍。
- **對話框**：圓角 16、標題 20。
- 電子書主題的三個色塊照舊（它們本身就是顏色樣本），畫布上的卡片、Excalidraw 自己的介面、文章與電子書內文的排版不動。

## 檢查

- `web/test/design-tokens.test.ts`：token 都有定義；`font-size` 的 px 只剩上面的例外；單一圓角只剩 2、3px；舊的一次性灰色不見了；`select` 都有 ⌄、沒有元件用 `background` 簡寫蓋掉它。
- 改之前、之後在設定、首頁、新增白板、卡片牆（桌機、手機）、管理訂閱、文章與選單、畫布、搜尋、書庫、帳號頁截圖比對；全部 e2e。
