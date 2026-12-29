# 0122. Landing page 本身就是一塊能玩的白板

- 狀態：採用
- 日期：2026-12-29
- 相關：[docs/landing.md](../landing.md)、[0044](0044-trial.md)（本機試用版）

## 背景

原本的 landing page 每一段都是左字右圖，要看影片或讀說明才知道產品在做什麼。開發者要求用 [google-gemini/demolab](https://github.com/google-gemini/demolab) 優化；這個 repo 是一組 agent 的 skill，不是套件，用到的是其中的 `gemini-frontend-design`（網頁設計指引）。開發者看過 demo 後同意整頁換掉。

## 決定與做法

- 照指引重新設計，不把 skill 或它的程式放進 repo。仍然是一個 `landing/index.html`，沒有 build、沒有套件。
- 顏色取自 logo：藍底、黃色便利貼。介面文字用 Noto Sans TC，Noto Serif TC 只給閱讀的內容（文章、引文），和站內的規則一樣。
- 第一屏是一塊白板：四張卡能用滑鼠、手指或方向鍵移動，箭頭跟著。往下可以點句子畫線並回到原文、改一張共用卡讓三塊白板一起變。全部只在頁面裡，不存、不送。
- 主要按鈕是「無需登入，免費試試」（試用版），「索取邀請」在頁首與頁尾。
- 影片在第二段，`preload="none"`，按了才下載與播放，不拖慢打開。
- 靜止時所有內容都看得到，動畫只動位置；`prefers-reduced-motion` 時全部關掉。
- 影片用同一個風格重做：一句話從收件匣、畫線、白板到搜尋找回原文。它是錄下來的網頁動畫，原始檔與錄影程式在 `scripts/landing-film/`，改字可以重錄。
