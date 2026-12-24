# 0043. 設定頁的分類版面

- 狀態：採用
- 日期：2026-11-18

## 背景

設定散在好幾頁，集中成一頁、左側分類。

## 決定與做法

- 設定頁 `/settings`、`/settings/<分類>`（`pages/SettingsPage.tsx`，只有擁有者；2026-11-18 開發者選的「左側分類」版面）：分類是「帳號」（`account`：登出、登出所有裝置、Google 帳號、空間（設了 `QUOTA_BYTES` 才有），`pages/AccountSection.tsx`）、「同步與備份」（`backup`）、「閱讀」（`reading`：文章字級、電子書字級與主題只在這裡調，2026-11-01 依開發者的要求拿掉閱讀頁與電子書閱讀器的 Aa）、「AI」（`ai`）、「Podcast 逐字稿」（`speech`）、「AI 連線與 API token」（`connections`：連接的 AI、API token），下面是開放原始碼授權與隱私權政策的連結。桌機左邊一欄分類、右邊是選到的那一類（`/settings` 是帳號），每一區是無框有陰影的卡片；分類欄（2026-12-07，開發者的要求）和文件的目錄、白板清單的分組欄一樣是 ribbon 旁殼上的側欄（`.area-side`、`usePageSide`、`SideDivider`，列高 32px、選到的是中性灰加粗體），1024px 以下按「設定的分類」蓋在頁面上打開、選了就關；手機 `/settings` 是分類清單，每一類自己一頁、左上「‹ 設定」回清單（`styles.css` 的 `.settings-shell[data-at]`）。不認得的分類轉回 `/settings`；以前的 `/account`、`/sync` 轉到 `/settings/account`、`/settings/backup`。「到設定」的連結直接開那一類（翻譯、AI 生成到 `ai`，Groq key 到 `speech`）。導覽列最下面（手機是 header 右邊）只有一個齒輪（帶同步狀態點），沒有人像、雲朵與浮動選單。e2e 在 `settings`、`sync-light`。
