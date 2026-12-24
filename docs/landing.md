# thinkspace.page 的 landing page

`landing/` 是純靜態網頁（`index.html`，沒有 build），放在 Cloudflare Pages，網域 `thinkspace.page`。和主站（Paul 的網站在 paul.thinkspace.page，別的帳號在「名稱.thinkspace.page」）分開，主站的部署不碰這個資料夾。

## Cloudflare Pages 設定（一次）

1. Workers & Pages → 建立 → Pages → 連接 Git，選 `think-space`。
2. Production branch：`main`；Build command 與 Build output directory 留空；Root directory：`landing`（不會裝 npm 套件）。
3. 設定 → Builds → Build watch paths：Include 只填 `landing/*`（改 app 時不重建）。
4. Custom domains → 加 `thinkspace.page`（Cloudflare 自動加根網域的 DNS 紀錄；`*.thinkspace.page` 的萬用字元紀錄不受影響）。

## GitHub 與自架

頁首、頁尾與「自己架一份」區塊（`#self-host`）連到公開的 repo。區塊裡的指令和 [README 的「自架」](../README.md#自架)一樣，README 改了指令或標題，這裡要一起改（「自架說明」連到 README 的 `#自架`）。

## 聯絡的信箱

`invite@thinkspace.page`：Cloudflare Email Routing 轉寄到 Paul 的 Gmail（thinkspace.page 的 Email → Routing rules）。
