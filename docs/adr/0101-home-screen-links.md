# 0101. 從 iOS 主畫面打開時，外部連結開到 Safari

- 狀態：採用
- 日期：2026-12-25
- 相關：[0031](0031-pwa.md)（加到主畫面）

## 背景

從 iPhone 主畫面打開的 Think Space 沒有網址列也沒有上一頁。文章裡的一般連結沒有 `target`，點了以後別的網站直接取代整個 app；有 `target="_blank"` 的則開在 app 裡的瀏覽視窗。開發者要求點連結時開到瀏覽器。

## 決定與做法

- `web/src/ui/home-screen-links.ts` 在整個頁面掛一個 click listener（`main.tsx`），只在 iOS 的主畫面 app（`navigator.standalone`）裡掛；一般瀏覽器、Android 與電腦的行為不變。
- 連到別的網站的 `https` 連結改開 `x-safari-https://…`，iOS 17 起會交給 Safari。這個 scheme Apple 沒有寫進文件，以後的 iOS 可能拿掉。
- iOS 16 以前（用同樣是 Safari 17 才有的 `URL.canParse` 判斷）與 `http` 連結（沒有對應的 scheme，硬開會是錯誤訊息）改成 `target="_blank"`：開在蓋在 app 上面的視窗，關掉就回來。
- 網站自己的頁面、頁面自己處理掉的點擊（提及、收件匣的閱讀）、編輯中的連結、下載照舊。
- 不經過 `<a>` 的兩個地方各自呼叫 `openInSafari`：EPUB 書裡的外部連結、白板上圖形的連結。HTML 文章的 iframe 另外掛同一個 listener；WebKit 可能不在不准跑 script 的 iframe 裡觸發它，那時連結照舊開在 app 上面的視窗。
- 只能指定 Safari，不會跟著 iOS 的預設瀏覽器：網頁沒有辦法知道預設瀏覽器是哪一個，Chrome 自己的 scheme 在沒裝 Chrome 的手機上是錯誤。
- 測試：`web/test/home-screen-links.test.ts`；e2e：`npm run e2e -w web -- home-screen-links`（Chromium 假裝是主畫面 app，檢查送出的網址；真的切換到 Safari 要在 iPhone 上看）。
