# 視覺重新設計：「書房」方向（白底）

日期：2026-10-27
樣稿：https://claude.ai/artifact/Qvy2WuZESkyAqF7U4VhKUk（A 書房，白底版）

## 目標

讓 Think Space 看起來像一間安靜的書房，而不是開發中的雛形：白底、襯線標題、書封式書架，配色延續網站 icon（藍底 `#2563eb`、黃色便利貼 `#fde047`）。

## 不做的事

- 不改任何資料流、API、同步、權限。
- 不改 Excalidraw 的版面（工具列位置不動），只換配色與圓角。
- 不載入外部或自架的網頁字型：中文字型檔太大，會拖慢「500 元素 1 秒內開啟」。襯線字用系統字型堆疊。
- 不改畫布底色（維持白色），不加點格背景（Excalidraw 沒有點格，自己畫會影響平移效能）。
- 便利貼不旋轉：卡片是 Excalidraw 的 embeddable，旋轉會讓選取框和內容對不齊。

## 設計語言

### 色彩（CSS 變數，定義在 `:root`）

| 變數 | 值 | 用途 |
|---|---|---|
| `--bg` | `#ffffff` | 頁面底色 |
| `--surface` | `#ffffff` | 浮動面板、卡片 |
| `--fg` | `#1f2a44` | 主要文字（墨藍） |
| `--muted` | `#646b78` | 次要文字（對白底 5.3:1） |
| `--line` | `#e6e8ec` | 框線 |
| `--line-strong` | `#d9dce3` | 輸入框框線 |
| `--accent` | `#2557d6` | 主色：連結、主要按鈕、選取 |
| `--accent-hover` | `#1a3f9e` | 主色 hover |
| `--accent-soft` | `#e3eafb` | 選取中的淺底 |
| `--highlight` | `#fde047` | 搜尋 highlight、便利貼按鈕點綴 |
| `--ok` / `--warn` / `--danger` | `#2f7a4f` / `#b45309` / `#b91c1c` | 狀態 |
| `--shadow` | `0 2px 10px rgba(31,42,68,.06)` | 浮動面板陰影 |

### 字型

- 內文：`-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`
- 標題（`--font-serif`）：`"Noto Serif TC", "Source Han Serif TC", "Songti TC", "PMingLiU", serif`，只用在頁面標題、書名、文字卡的 h1–h3。

### 形狀

- 浮動面板圓角 12px、按鈕 10px、膠囊（搜尋框、標籤）999px。
- 主要按鈕：藍底白字；次要按鈕：白底、`--line-strong` 框線。

## 各頁面

1. **共用基礎**（`styles.css`）：變數、按鈕（主要／次要／危險）、輸入框、focus 樣式（`--accent` 2px outline）。
2. **書架首頁**：頁首（icon + 襯線「Think Space」+ 膠囊搜尋框 + 登入／登出），標題「我的書架」（訪客看到「書架」），新增書的輸入框與按鈕。space 用書封格狀排列：3:4 書封，顏色由 space id 決定（固定色盤），書名襯線字，左下角「公開／隱藏」標籤；書封下方顯示更新時間，擁有者另有改名、公開切換、刪除按鈕。
3. **畫布**：標題島（返回、襯線書名、儲存狀態）、選取工具列、關聯面板、提及選單、過期提示都改成白色面板 + 新陰影與圓角；Excalidraw 的主色改成 `--accent`（`--color-primary` 系列變數）。
4. **卡片**：文字卡標題用襯線字，提及連結用主色、底線較淡；表格與引用改用新框線色。便利貼色盤不變（已存的顏色要相容）。
5. **搜尋頁、登入頁、找不到頁**：沿用頁首與新元件；搜尋結果用卡片列表，highlight 用 `--highlight`。

## 相容性

- e2e 依賴的文字、role、aria-label 與 class（`.card`、`.hit`、`.canvas-title .space-name`、`.save-status`、`.relations-panel`、`.mention-menu` 等）全部保留。
- 首頁每個 space 仍是 `listitem`，裡面的連結名稱就是 space 名稱，「改名／設為公開／刪除／新增 space」等按鈕文字不變。

## 驗證

- `npm test`、`npm run typecheck --workspaces --if-present`
- `npm run e2e -w web`（含 perf 與 privacy）
- 截圖首頁、畫布、搜尋頁，桌面與手機寬度各一張。
