# thinkspace.page 的 landing page

`landing/` 是純靜態網頁（`index.html`，沒有 build），放在 Cloudflare Pages，網域 `thinkspace.page`。和主站（Paul 的網站在 paul.thinkspace.page，別的帳號在「名稱.thinkspace.page」）分開，主站的部署不碰這個資料夾。

設計的決定見 [ADR 0122](adr/0122-landing-is-a-board.md)。顏色、字級都在 `index.html` 開頭的 `:root`；標題以外的字只用三種大小（`--heading`、`--body`、`--small`）。不在 e2e 的範圍，改完用瀏覽器在電腦與手機寬度各看一次。

## Cloudflare Pages 設定（一次）

1. Workers & Pages → 建立 → Pages → 連接 Git，選 `think-space`。
2. Production branch：`main`；Build command 與 Build output directory 留空；Root directory：`landing`（不會裝 npm 套件）。
3. 設定 → Builds → Build watch paths：Include 只填 `landing/*`（改 app 時不重建）。
4. Custom domains → 加 `thinkspace.page`（Cloudflare 自動加根網域的 DNS 紀錄；`*.thinkspace.page` 的萬用字元紀錄不受影響）。

## GitHub 與自架

頁首、頁尾與「自己架一份」區塊（`#self-host`）連到公開的 repo。區塊裡的指令和 [README 的「自架」](../README.md#自架)一樣，README 改了指令或標題，這裡要一起改（「自架說明」連到 README 的 `#自架`）。

## 介紹影片

`promo.mp4`（33 秒、1080p、沒有聲音）與封面 `promo-poster.jpg` 是錄下來的網頁動畫：`scripts/landing-film/film.html`，每一格只由時間決定（`render(秒)`）。改了之後跑 `node scripts/landing-film/record.mjs` 重錄（要 Chrome、ffmpeg 與網路），兩個檔案一起 commit。

## 聯絡的信箱

`invite@thinkspace.page`：Cloudflare Email Routing 轉寄到 Paul 的 Gmail（thinkspace.page 的 Email → Routing rules）。
