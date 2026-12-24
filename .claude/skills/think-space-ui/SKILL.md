---
name: think-space-ui
description: Think Space 網頁（web/）的字級與元件規範。做新畫面、新對話框、新面板，或改任何 web/src 的樣式與元件時先讀，照這裡的字級、按鈕、Icon 按鈕、輸入框、提示訊息、空狀態、分頁、對話框、徽章與選單的寫法做。
---

# Think Space 的字級與元件規範

全站只有一份樣式 `web/src/styles.css`，最上面 `:root` 是 token。新的東西**只用 token 與這裡列的共用 class**，不寫色碼、px 字級、px 圓角、自己的按鈕大小。`web/test/design-tokens.test.ts` 會擋住大部分的例外。設計與理由見 `docs/superpowers/specs/2026-11-26-ui-components-design.md`。

這份管**長什麼樣子**（用哪個 token、哪個 class）。元件**怎麼運作**（原生的 `<dialog>`、浮層、鍵盤與輸入法、表單驗證、動畫、無障礙、效能）在另一個 skill `think-space-web`，寫互動時兩份都讀。做完新畫面，對照最後的「檢查清單」。

## 字體

- **UI 一律無襯線**（`body` 的 `--font-sans`，不用另外設）。
- **襯線（`--font-serif`）只給閱讀的內容**：文章標題、文章內文與卡片裡的標題、引文、書封上畫的書名。頁面標題、對話框標題、面板標題、清單標題都**不**用襯線。

## 字級（7 級，各有用途）

| token | px | 粗細 | 用在 |
|---|---|---|---|
| `--text-2xl` | 26 | 700 | 頁面標題（`PageHead`：書庫、設定、收件匣、白板、卡片…） |
| `--text-xl` | 20 | 700 | 對話框標題（`.modal h2`）、設定頁的分類標題 |
| `--text-lg` | 17 | 600 | 頁面裡的區塊標題（書庫的類型、搜尋結果的分區）、清單裡的主要標題 |
| `--text-base` | 15 | 400／600 | 網站預設文字；卡片標題（600）；`lg` 的按鈕與欄位 |
| `--text-md` | 14 | 400 | 按鈕、輸入框、目錄樹、側欄、選單項目、提示列、通知 |
| `--text-sm` | 13 | 400／600 | 說明灰字（`--muted`）、欄位標籤（600）、`sm` 按鈕、chip、segmented、AI 對話 |
| `--text-xs` | 12 | 400 | 徽章、數量、時間、表頭、ribbon 的字 |

例外（只有這些可以寫 px）：文章內文 `calc(16px * var(--article-scale))`、文章標題 30px（手機 25px）、觸控螢幕上的輸入框 16px（防 iOS 放大，已經在 `(pointer: coarse)` 統一處理，**元件不要自己寫**）。

## 文字按鈕

原生 `<button>` 就是預設的樣子，不要自己畫外框。

- 外觀：預設（白底灰框）、`.primary`（藍底白字）、`.ghost`（沒有框）、`.danger`（紅字）。
- 大小：`.sm` 28（工具列、清單裡的動作）、預設 34、`.lg` 40（登入、手機底部的主要動作）。字跟著大小走（13／14／15），不要另外設 `font-size`、`padding`、`height`。
- 一個區塊（對話框、工具列、卡片）**最多一個 `.primary`**，放在最右邊。
- 看起來像按鈕的連結：`a.button-link`（`.sm` 也有）。

## Icon 按鈕

```tsx
<button type="button" className="icon-only" aria-label="收起" title="收起"><X size={18} /></button>
```

- `button.icon-only`：正方、沒有框、灰色 icon；滑過灰底，`aria-pressed="true"` 或 `aria-expanded="true"` 時是淡藍底藍 icon。
- 大小：`.sm` 28（icon 16）用在清單列的 ⋯、排序；預設 34（icon 18）用在面板頭、工具列；`.lg` 40（icon 20）。觸控螢幕上 sm 與預設自動變 40。
- `.bordered`：白紙上單獨一顆、需要邊框的時候。
- **一定要有 `aria-label`**（加 `title` 讓滑鼠看得到）。
- 不要自己寫 `width: 28px; height: 28px`。在別人的元件裡（例如 `Menu` 的 `.menu-button`）要調大小時，用 `var(--control-h-sm|--control-h|--control-h-lg)`、`var(--radius-md)`，滑過用 `var(--bg-hover)`（灰），不用藍色。

## 輸入框（input、select、textarea）

- 原生的 `input`、`select`、`textarea` 已經是規範的樣子（高度和按鈕一樣、10 圓角、藍色 focus 外框）。`.sm`／`.lg` 改大小。不要自己設 `height`、`font-size`、`border`。
- `select` 的 ⌄ 是畫好的，**不要用 `background` 簡寫蓋掉**。
- 標籤在上面、13／600，說明 13 灰字在下面，錯誤換成 `<p className="error">`。對話框裡用：

```tsx
<label className="modal-field">
  <span>書名</span>
  <input value={title} onChange={…} />
</label>
```

## 對話框

- **新的對話框一律用原生 `<dialog className="modal xxx">` 加 `showModal()`**（行為見 `think-space-web` 的「對話框」，例子：`reader/MoveDialog.tsx`、`books/CategoriesDialog.tsx`、`pages/TrashSection.tsx` 的確認）。舊的 `.modal-backdrop` > `.modal`（div）留著，改到那個對話框時順便換成 `<dialog>`。
- `.modal`：16 圓角、24 內距，標題是 `<h2>`（20／700，無襯線）。
- 寬度只有三種：`--dialog-sm` 400（確認）、預設 `--dialog-md` 480（一般表單）、`--dialog-lg` 560（裡面有清單）。用 `.modal.xxx { max-width: var(--dialog-lg); }`。
- 底部 `.modal-actions`：按鈕用預設大小（不要另外加 padding），主要按鈕在最右，刪除在最左（`.modal-delete`）。
- 欄位用 `.modal-field`（見上）。

## 提示訊息

只有兩種：

1. **提示列** `.notice`（在內容裡、不會自己消失）：`.notice`（資訊，藍）、`.notice.ok`（成功，綠）、`.notice.warn`（注意，黃）、`.notice.danger`（錯誤，紅）。後面可以放一個 `sm` 按鈕（自動靠右）。需要讀屏時加 `role="status"`（一般）或 `role="alert"`（錯誤）。
2. **通知** `.toast`（浮在底部中間，4 秒後消失；有「復原」時 8 秒）：深色底白字，裡面的按鈕自動變成淡藍的無框按鈕。白板上的通知放上面（`.ai-toast`），因為下面是 Excalidraw 的工具列。

不要再新增別的 `xxx-notice`、`xxx-toast` 顏色組合。一行簡單的錯誤字用 `<p className="error">`。

## 空狀態

- 頁面上：`.empty-state`（虛線框、置中）：第一行說缺什麼（15），第二行灰字補充（`<p>` 的第二個或 `.hint`，13），最多一個按鈕。
- 面板或清單裡（空間小）：一行 `<p className="empty-note">`（13 灰字），例如「還沒有人提到這篇」。

## 分頁

- **整頁在切換內容**（收件匣的待處理／全部、搜尋結果）：底線式 `.tabs`，裡面是 `<a aria-current="page">` 或 `<button role="tab" aria-selected>`。
- **面板或對話框裡在切換**（文章右欄、電子書側欄、白板資訊面板、畫線對話框）：`.segmented`（`role="tablist"`，按鈕 `role="tab" aria-selected`）。
- 一組裡選一個的設定（播放速度、effort）也是 `.segmented`；可開關的篩選是 `button.chip`（`aria-pressed`）。

## 徽章與數量

- 狀態徽章 `.badge`（膠囊、淡底深字，12）：`.badge.public`（綠）、`.badge.warn`（黃）。
- 未讀數：只在導覽列（`.ribbon-badge`，藍底白字 12、18 高）。
- 數量：名稱後面的灰字 `<span className="count">3 本</span>`，不加框。

## 選單

用 `ui/Menu.tsx` 的 `Menu`，不要自己畫彈出清單（鍵盤規則見 `think-space-web`）。項目高 32、字 14、可以有 16 的 icon；危險的項目（刪除）紅字、放最後、上面一條分隔線。

## 已經統一的（照用）

- 卡片：`--card-radius`、`--card-shadow`、`--card-pad`，沒有框線。
- 面板頭：高 `--panel-head`（48）。
- 側欄清單列：高 32、頂層粗體（目錄、收件匣訂閱欄、白板分組欄共用）。
- 顏色：中性 `--gray-*`、`--fg`、`--muted`、`--line`；滑過 `--bg-hover`；選中（內容裡）`--bg-selected`；殼上的滑過 `--overlay-hover`。

## 檢查清單（新畫面做完時）

- [ ] 沒有新的色碼、px 字級、px 圓角；在 web/ 下 `npx vitest run test/design-tokens.test.ts test/tsx-rules.test.ts test/bundle-boundaries.test.ts` 通過（CSS 的 token、TSX 的 inline style 與 Icon 按鈕的名稱、每頁下載的東西）。
- [ ] 頁面標題用 `PageHead`（26），沒有襯線；對話框標題 20。
- [ ] 按鈕、Icon 按鈕、欄位用原生元素加規範的 class，沒有自己設高度。
- [ ] 每個 Icon 按鈕有 `aria-label`。
- [ ] 提示用 `.notice`／`.toast`，空的時候用 `.empty-state`／`.empty-note`。
- [ ] 分頁：整頁 `.tabs`、面板 `.segmented`。
- [ ] 手機（窄螢幕、觸控）看過一次：按鈕至少 40、字不小於 12。
- [ ] 有互動的話，`think-space-web` 的檢查清單也過一次。
