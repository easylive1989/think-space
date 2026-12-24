# Think Space 剪輯（Chrome 擴充功能）

像 Obsidian Web Clipper：按一下工具列的圖示，把正在看的網頁存進收件匣（側欄的「存網址」），讀過再「放到文件」；30 天內沒放到文件就刪掉（2026-11-24 以前是存到文件的「未分類」）。內容取自瀏覽器畫好的畫面，所以要登入、付費牆後面、要靠 JS 才畫得出來的頁面也存得到。正文判斷與 markdown 轉換用的是 Obsidian Web Clipper 的擷取程式庫 Defuddle，效果和它一致。

## 安裝

1. 從 repo 取得 `extension/` 資料夾。
2. Chrome 打開 `chrome://extensions`，打開右上角「開發人員模式」。
3. 按「載入未封裝項目」，選 `extension/` 資料夾。
4. 建議在拼圖圖示裡把「Think Space 剪輯」釘選到工具列。

更新：`git pull` 之後在 `chrome://extensions` 按擴充功能上的重新載入。

## 使用

- 第一次用先到選項填你的 Think Space 網址（見[選項](#選項)）。沒填時按圖示只會說「還沒設定網站」並連到選項，什麼都不讀、不送。
- 先在同一個 Chrome 登入 Think Space（擴充功能用網站的登入 cookie，不存任何 token）。沒登入時會顯示「請先登入」。
- 按圖示就存整頁。頁面上有選取的文字時，會問「只存選取」或「整頁」。
- 存好顯示「已存到收件匣」與打開文章（在收件匣裡讀）的連結；同一個網址（不算 `#` 後面）存過了，顯示「這個網址已經存過了」，不覆蓋。
- `chrome://` 頁面、Chrome 線上應用程式商店、PDF 檢視器不能剪輯。
- YouTube 影片會連逐字稿一起存（和 Obsidian Web Clipper 一樣，「Transcript」一段，每句前面有時間）。影片沒有字幕、或 YouTube 不給時，就只存標題與說明。抓字幕最多要等十幾秒，popup 這時顯示「正在讀取這一頁…」。

## 收件匣的 YouTube 影片

收件匣裡 YouTube 影片（`youtube.com/watch?v=`、`/shorts/`）的「存成文章」由擴充功能來存，和按工具列圖示存一樣（連逐字稿），伺服器不自己抓 YouTube（YouTube 給伺服器的只有「YouTube」幾個字）。按下後擴充功能在背景開一個靜音的分頁載入影片，用同一個 `grabPage` 讀完就關掉，網頁再把讀到的頁面送到 `POST /api/inbox/<id>/clip`，存進選的資料夾、把條目標成已存。沒裝擴充功能（或還是 0.3.0 以前的版本、選項還沒填這個網站）時，收件匣說要裝或重新載入擴充功能，並在它的選項填這個網站的網址，不會改由伺服器抓。其他網站的條目照舊由伺服器抓。

## 選項

在擴充功能的「選項」填 Think Space 的網址，沒有預設值（[ADR 0098](adr/0098-no-owner-defaults-trust-proxy.md)），例如 `https://think.example.com`，開發時指向 `http://localhost:5173`；剪下來的網頁存到那個網站（要先在那個網址登入）。存網址時 Chrome 會要求那個網站的權限。收件匣用的橋（`bridge.js`）只放在這裡設定的網站上，改了網址之後要重新整理 Think Space 的頁面。

擴充功能沒有那個網站的權限時（例如在擴充功能的「網站存取權」限制了網站），Chrome 會擋掉請求，以前只會寫「連不到」；現在 popup 先檢查權限，沒有就寫「還沒有權限」並連到選項，選項頁也會提醒，按「儲存」允許就好（2026-11-18）。

從 0.5.2 以前升級：以前的預設網址與它的權限都拿掉了，沒在選項存過網址的要到選項填一次，存過的要再按一次「儲存」讓 Chrome 給權限，然後重新整理 Think Space 的頁面。

## 運作方式

- popup 用 `chrome.scripting.executeScript`（`activeTab`）在分頁裡執行 `extension/clip.js` 的 `grabPage`：複製畫面上的 DOM，拿掉看不見的元素（`display: none`、`visibility: hidden`，伺服器沒有樣式可判斷）與 script、style，圖片換成實際載入的網址；有選取時另外帶選取範圍的 HTML。
- YouTube 影片（`youtube.com/watch?v=`、`/shorts/`）：`grabPage` 照 Defuddle 的 YouTube 擷取器（Obsidian Web Clipper 在瀏覽器裡跑的那段）找逐字稿，依序是：已經打開的轉錄稿面板 → 網頁裡 `ytInitialPlayerResponse` 列的字幕軌（確認是同一支影片，YouTube 站內換影片時舊資料還在）→ YouTube 播放器 API（IOS、WEB client）列的字幕軌 → 按「顯示轉錄稿」打開面板等它出現。2026-12 起 YouTube 的字幕檔網址要 PoToken（網址帶 `exp=xpe`），沒有就回 200、內容是空的，播放器 API 也常回 `LOGIN_REQUIRED`，所以多半靠最後一步打開面板；面板有新舊兩種：舊的是 `ytd-transcript-segment-renderer`，新的是 `transcript-segment-view-model`（時間在 `.ytwTranscriptSegmentViewModelTimestamp`，字在 `.ytAttributedStringHost`，面板沒有 `target-id`），兩種都讀，新的面板已經打開時從送出的網頁拿掉，只送一份。字幕軌選講的那個語言：先看影片原始音軌（`adaptiveFormats` 裡 `audioIsDefault` 的那條，例如 `en-US.4`）的語言，沒有時，自動字幕只有一種語言才用它；有人工字幕用人工的，沒有用自動字幕。YouTube 自動配音的影片每種配音都有一條自動字幕（`hnxn16HtLIk` 有 20 條，播放器 API 列的第一條是孟加拉語、網頁列的第一條是日文），所以不能拿第一條自動字幕當原文。都不知道時用原始音軌的預設字幕（`defaultCaptionTrackIndex`，播放器 API 只給 `captionTrackIndices`，取第一個），再來英文。頻道名稱：YouTube 頁面裡標頻道的 microdata 是隱藏的（會被拿掉），所以 `grabPage` 在 body 開頭補一個 `itemprop="author"`（取自 `ytInitialPlayerResponse.videoDetails.author`），不然 Defuddle 會把結構化資料裡某則留言的作者當成作者。都是從分頁本身、用使用者的登入狀態向 youtube.com 要，伺服器不對外抓。找到的逐字稿寫成 YouTube 轉錄稿面板的 HTML（`ytd-transcript-segment-renderer`）放進送出的網頁，伺服器的 Defuddle 讀它排成「Transcript」。章節標題不會帶（Defuddle 從 `ytInitialData` 讀章節，那段 script 沒送）。
- 送到 `POST /api/articles/clip`（`extension/api.js`），伺服器在 worker thread 用 Defuddle 擷取（`server/src/infrastructure/web/clip.ts`），不對外抓任何東西。HTML 最多 5 MB。
- 頁面裡的 `[[`、`{{` 會被跳脫，不會變成提及或變色。
- 收件匣（`background.js`、`bridge.js`）：service worker 用 `chrome.scripting.registerContentScripts` 把 `bridge.js` 放在選項裡的網站（`document_start`），它在 `<html>` 標上 `data-think-clipper="<版本>"`，網頁看這個知道有擴充功能。網頁 `postMessage({ to: "think-clipper", type: "grab", id, url })`，橋轉給 service worker，service worker 確認是那個網站來的、網址是 YouTube 影片（`api.js` 的 `videoAddress`，別的網址一律不開），開背景分頁、等載入完、`executeScript(grabPage)`、關分頁，把 `{ page }` 或 `{ error }` 交回網頁（`web/src/reader/clipper-bridge.ts`，只收同一個頁面、同一個 origin 來的回答）。擴充功能需要 youtube.com 的 host 權限，因為背景分頁沒有 `activeTab`。

## 測試

- `web/test/extension.test.ts`：`grabPage`、`sendClip`、`videoAddress`、`background.js` 放橋的時機，與擴充功能的檔案不帶任何人的網址；`web/test/clipper-bridge.test.ts`：網頁這邊的橋。
- `npm run e2e -w web -- clipper`：用 Playwright 下載的 Chromium 載入擴充功能（品牌版 Chrome 已不能從指令列載入擴充功能），剪輯一個用 JS 畫出內文的頁面，也從收件匣存一支 YouTube 影片（假的 YouTube 只有瀏覽器連得到，伺服器連不到）。
