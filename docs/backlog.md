# 待辦與已知的小問題

P1–P9 都已完成並上線。這份清單是各階段最終審查時「延後處理」、至今還沒做的項目，以及等使用者決定的事。都不影響正常使用。動手前先和使用者確認要做哪些（一次一個小 task）。

最後整理：2026-11-01。

## 等使用者決定或親自做

- [ ] **連結 Google 帳號時再問一次密碼（2026-11-20 的 review；2026-12-09 管理頁拿掉後更新）：** 有密碼的網站上如果有 XSS，可以趁擁有者開著分頁把攻擊者的 Google 帳號綁到主帳號（`POST /api/auth/google/link` 只要 session），之後用它登入。擁有者還能用密碼登入再換回來；沒有密碼的網站已經不能換 Google 帳號（409 `google_only`）。做法：連結前再輸入一次密碼。

- [ ] **本機安裝 `think` 與 skills：** `bash cli/scripts/install.sh`，會裝全域指令並把 skills 連結到 `~/.claude/skills/`。使用者上次選擇先不要。
- [ ] **P8 真機驗收：**
  - 電腦：登入、新增卡片、上傳圖片，導覽列的同步 icon 是綠的。
  - 無痕視窗：首頁只有「這裡的內容要用分享的連結打開」；用分享的連結打開公開 space，隱藏的打不開。
  - 手機：捲動長卡片、點提及、按「顯示全部」、搜尋。
- [ ] **看一下線上的「Think Space e2e 測試」space：** 確認 AI 整理的排版合意（隱藏 space）。
- [ ] **書庫的 iPhone 實機驗收：** 上線後在 iPhone Safari 上傳一本 PDF 與一本 EPUB（最好有一本直排的）、打開、PDF 雙指縮放、EPUB 左右滑動與點兩側翻頁、點中間叫出工具列、選取文字送到 space。開發環境只用 Chromium 的手機尺寸測過，而且雲端環境的中文字型畫不好直排。
- [ ] **AI 翻譯的實機驗收：** 上線後在設定頁填真的 Claude API key（只存在那個瀏覽器），翻一篇長的英文網頁文章與一篇 YouTube 逐字稿，看譯文的格式、提及、逐字稿時間是否正常，以及費用（Claude Console 的用量）。開發環境只用假的 Claude API 測過。
- [ ] **security review（2026-11-01）留給使用者做的，可選：** 在 Cloudflare 加 `POST /api/auth/login` 的 rate limiting rule（伺服器已有每 IP 一分鐘 5 次）。已做的：Cloudflare 的 HSTS 2026-11-01 開了（6 個月、不含子網域、不 preload、加 nosniff）；VPS 上的備份檔 `.env.before-think-token` 已刪掉，`~/think-space/` 只剩 `.env`。
- [ ] **security review 沒做的：** ~~Claude API key 在 `think.db` 裡是明文~~（2026-11-18 起 AI key 只存在瀏覽器，伺服器不存；舊的值在 Litestream 7 天、R2 快照 30 天過期前還在，要到供應商換 key）；訪客讀取沒有快取或限流；~~cookie 沒改成 `__Host-` 前綴~~（2026-11-19 改了：https 用 `__Host-ts_session`，http 開發照舊 `ts_session`）。
- [ ] **Claude connector 上線後的實機驗收（2026-11-13）：** 照 [docs/connector.md](connector.md) 在 claude.ai 加自訂 connector，走一次授權，問 Claude 幾個問題（搜尋、讀白板、讀文章），勾「也允許修改」再連一次試寫入（新增筆記、在白板上加便利貼），手機的 Claude App 也試一次。開發環境只用 MCP SDK 的 client 與假的 Claude callback 測過，沒有真的經過 claude.ai。若 Cloudflare 的 Bot Fight Mode 或 WAF 擋到 Anthropic 的 `160.79.104.0/21`，要在 Cloudflare 放行 `/mcp`、`/.well-known/*`、`/api/oauth/*`。
- [ ] **CI 的 e2e 要不要擋合併：** 2026-12-25 起 GitHub Actions 會跑 e2e，但只回報（[ADR 0104](adr/0104-e2e-in-ci.md)）。累積幾週紀錄後，看各情境的失敗率再決定。

- [ ] **AI 翻譯沒保護縮排四格的程式碼：** `server/src/domain/translation.ts` 的 `protect` 保護 ``` 與 ~~~ 圍起來的程式碼（含清單裡縮排的），但不認得只靠縮排四格的程式碼區塊（和清單的接續段落分不開），這種程式碼會被送去翻。剪輯與存網址存下來的都是 ``` 圍起來的，所以先不處理。
- [ ] **`perf` e2e 在 main（b07250d）就失敗：** 雙擊長便利貼後 5 秒內沒有進入編輯（`web/e2e/scenarios/perf.ts` 的 `once`，等 `.tiptap` 取得焦點）。原因還沒查。2026-11-01 做 AI 翻譯時發現，和翻譯無關。 2026-12-25 在雲端開發環境單獨跑 3 次都過，沒有重現。
- [ ] **`pdf-reader` e2e 時好時壞，在 main（e8cb3c7）也一樣：** 最常卡在「讀到最後」後 reload 書庫，等不到那本書的「讀完了」（`web/e2e/scenarios/pdf-reader.ts` 第 164 行；伺服器的 progress 已經是 1）。偶爾是拖曳選取 PDF 兩行時只選到「認知」兩個字（第 228 行）。2026-12-15 在 main 單獨跑 3 次壞了 2 次，之後連續 6 次都過，原因還沒查。做「送到文章」時發現，和那次的修改無關。 2026-12-25 在雲端開發環境跑 14 次都過，沒有重現，原因仍不明。
- [ ] **`highlights` e2e 在 main（341e283）就失敗：** 第 4 步改成藍色之後馬上點那段畫線，文章上還讀不到藍色的畫線（`web/e2e/highlight-helpers.ts` 的 `paintedAt` 拿不到 `think-hl-blue`）。可能是情境少等了重畫，原因還沒查。2026-11-09 拿掉 Notion 時發現，和那次的修改無關。 2026-12-25 在雲端開發環境跑 14 次都過，沒有重現。

- [ ] **心智圖：用輸入法直接打字開始改節點（2026-11-26）：** 選取節點後直接打注音、拼音時，編輯器在同一個 keydown 換上並取得焦點（`mindmap/MindMapPage.tsx` 的 `onKeyDown`，`e.key === "Process"`），組字可能從第二個字才開始（各瀏覽器、輸入法不一樣，開發環境只有 Chromium、沒有真的輸入法）。用 `F2`、雙擊或手機的「編輯」開始就沒有這個問題。要在 macOS 與 iPad 的注音實機試過再決定要不要改。
- [ ] **心智圖：沒有真的觸控板與手機實機試過（2026-11-26）：** 兩指捏合縮放、單指捲動、點選與底部那一列在 Chromium 的手機模擬過（e2e `mindmap`），iOS Safari 的捲動慣性與捏合要在 iPhone 上看。

## 之後要刪的暫時程式

- [ ] **舊的 `ts_session` cookie 換成 `__Host-ts_session`（2026-11-19）：** `server/src/http/app.ts` 在 https 時，沒有 `__Host-ts_session` 的瀏覽器照收舊名字的 `ts_session`，收了就換成 `__Host-` 並清掉舊的；登出時兩個都清（`auth-routes.ts` 的 `endSession`）。session 最多 30 天，所以 2026-12-20 以後還沒換過的都已經過期，可以把這段拿掉（http 開發用的 `ts_session` 名字留著）。

- [ ] **框卡、純文字轉便利貼（2026-11-18 統一卡片時加的）：** `server/src/db/schema.ts` 的 `turnShapeCardsIntoStickies` 開資料庫時把帶 `customData.shape` 的便利貼轉成一般便利貼，`CanvasService.save`（`domain/canvas.ts` 的 `withoutCardShapes`）與畫布（`element-mapping.ts`）收到舊分頁寫的也轉（共用的 `shared/src/elements.ts` 的 `plainSticky`）。正式站部署一陣子、確認 `elements` 沒有 `$.customData.shape` 之後可以刪。設計見 [docs/superpowers/specs/2026-11-18-unified-cards-design.md](superpowers/specs/2026-11-18-unified-cards-design.md)。
- [ ] **文字卡轉便利貼（2026-11-01 拿掉文字卡時加的）：** `server/src/db/schema.ts` 開資料庫時把 `kind = 'markdown'` 的元素轉成便利貼。正式站已經跑過，Notion 同步也在 2026-11-09 拿掉了（不會再從 Notion 讀到舊的文字卡），先確認正式站的 `elements` 沒有 `kind = 'markdown'` 就可以刪，連同 `ELEMENT_KINDS` 裡只給讀舊資料用的 `"markdown"`，以及搜尋結果的 `markdown: "文字卡"` 標籤（`web/src/search/SearchResults.tsx`）。設計見 [docs/superpowers/specs/2026-11-01-remove-text-cards-design.md](superpowers/specs/2026-11-01-remove-text-cards-design.md)。

## think CLI（P9）

- [ ] 刪除一個已在別處刪掉的元素時，伺服器回報衝突，畫布顯示「已在其他地方更新」。其實結果相同，應視為成功。（`server/src/domain/canvas.ts` 的 `planSave`）
- [ ] `think read`（與 connector 的 `read_space`）的元素範圍與 `bounds` 用 `x..x+width` 計算，往左或往上畫的箭頭、線條會算錯（points 可以是負的），會讓 `bounds` 比實際大。（`shared/src/space-reading.ts`）
- [ ] `update` 會遞增 Excalidraw 的 `version`，但 `buildArrow` 的綁定、`routeArrow`、刪除時的連帶修改不會。目前無害，日後若依版本合併會出問題。
- [ ] `think apply` 在寫入前就上傳圖片；後面的操作失敗時，那些檔案會留著沒被用到。
- [ ] `think read` 沒有考慮 `angle`，旋轉過的圖形回報的是未旋轉的範圍。
- [ ] 公開 space 改成隱藏或刪除後，開著的訪客分頁會每 10 秒收到 404 並一直輪詢下去。

## 畫布與編輯（P4、P5）

- [ ] **閱讀時的 space 面板，之後可做：** 從文章、書把選取的字拖進面板變成便利貼（2026-11-03 Paul 說先不做）。面板窄於約 730px 時 Excalidraw 用手機版面（卡片按鈕在右下的 ＋），寬一點才有選取設定面板。
- [ ] 存檔佇列的 `observe()` 每次 onChange 都比對整個場景。
- [ ] `onChange`、`validateEmbeddable`、`UIOptions` 每次 render 都重建，存檔狀態變化時會讓 Excalidraw 重新 render。
- [ ] 雙擊命中判斷沒有考慮旋轉、框的裁切與工具列位置。
- [ ] 檢視模式下，寫在程式碼區塊裡的提及會被當成 HTML 顯示。
- [ ] 部分錯誤訊息不是中文；存檔狀態的詳細說明只放在 title（滑鼠移上去才看得到）。
- [ ] 複製貼上的卡片，link 裡仍是原卡的 id。目前程式不從 link 解析 id，所以無害。
- [ ] 分頁標題（`document.title`）沒有顯示 space 名稱。
- [ ] 每次存檔後，同步 icon 會再讀一次備份狀態。
- [ ] 每次自動存檔，關聯面板會重新抓兩次。
- [ ] 正在編輯的卡片裡，提及顯示的是存檔當時的名稱，不是最新名稱。
- [ ] 擁有者看到的提及標籤，用的是巢狀提及的舊名稱。
- [ ] 提及名稱快取的競爭：查詢進行中剛好被清除時，可能顯示改名前的名稱，直到下次存檔。
- [ ] **升級 Excalidraw 時：** `web/scripts/patch-excalidraw.mjs`（安裝時拿掉卡片與嵌入的 ↗）只認 0.18.1，換版本會讓安裝失敗；要在新版找到畫連結圖示（`renderLinkIcon`）與判斷點到連結（`isPointHittingLink`）的地方重寫，再跑 e2e `canvas`。UI 改版 Task 7 放進 Excalidraw 選取面板的卡片設定也要重新檢查。 授權頁的字型清單（`web/src/pages/font-licenses.ts`）與沒附授權檔的套件的著作權人（`web/vite-licenses.ts` 的 `HOLDERS`）也要重看。

## 閱讀區（PR A）

- [x] PR B：貼網址存文章（Readability 擷取、SSRF 防護）。
- [ ] 存網址（`think article save`、收件匣）只收 HTML：PDF、需要登入或用 JavaScript 才畫出內容的網頁（多數 SPA）存不到正文。這類網頁改用 Chrome 擴充功能剪輯（`extension/`）；PDF 兩邊都還不行。
- [ ] 存網址的圖片仍連到原網站，原網站拿掉或擋外連就看不到。
- [x] PR C：RSS 訂閱與收件匣、OPML 匯入。
- [ ] 訂閱只能 30 分鐘一起抓，不能每個訂閱設不同頻率；抓失敗不會退避，下一輪照樣抓。
- [ ] 每次解析（網頁、feed、OPML）都開一個新的 worker thread，而且都載入完整的擷取程式；訂閱很多時背景 CPU 偏高，可以改成常駐的 worker。
- [ ] OPML 匯入在一個請求裡逐一訂閱（最多 200 個），很多個時要等好幾分鐘，畫面沒有進度。
- [ ] 收件匣一次最多列 500 則，沒有分頁。
- [ ] 收件匣的條目只有摘要，要「存成文章」才抓全文；只在 feed 裡有全文、原網頁要登入的網站存不到正文。
- [x] PR D：閱讀檢視畫線「送到 space」。
- [ ] 畫線選單（顏色、送到 space）在手機上可能被系統的選取選單擋住；選取跨過表格或清單時，引文只留純文字（不含 markdown 格式）。
- [ ] 文章在編輯模式（TipTap）時不畫畫線，存檔回到閱讀檢視才畫。
- [ ] 文章編輯器的變色工具列固定在儲存列旁，選取文字才出現；選取範圍移動時位置不跟著更新。
- [ ] 資料夾與文章的排序只有名稱，沒有手動排序。
- [ ] Defuddle 在 linkedom 上處理大網頁很慢，而且比元素數成長得快（2026-10-31 在開發環境量：約 8 千個元素 2 秒、2 萬個 7 秒、4 萬個 19 秒），超過 `parse-worker.ts` 的 15 秒就回 `too_large`。一般文章（幾千個元素）沒問題；存網址、`think article save` 遇到超大網頁會失敗（以前的 Readability 不會），收件匣會改存 feed 的全文。先拆掉 script、style 幾乎沒幫助，時間花在 Defuddle 走訪元素。剪輯也一樣。
- [ ] 存網址與剪輯時 Defuddle 不跳脫單一的 `~`：「3~5 次，每次 10~20 分鐘」在閱讀檢視被 marked 畫成刪除線（標籤與摘要在兩個數字中間的 `~` 照原文留著）。可以在 `clip.ts` 的 `defuseMarkdown` 跳脫內文（不含程式碼）的 `~`；已經存的文章不會自己變。（Readability＋turndown 已在 2026-10-31 拿掉，存網址改走 `clipPage`。）
- [ ] 大綱與標籤把 HTML 區塊（`<!-- … -->`、`<div>` 裡的幾行）當 markdown 讀：註解裡的 `## 草稿` 在大綱多算一個標題（marked 不畫），點了之後的標題會捲錯位置。

## 書庫（電子書）

- [ ] 沒有 OCR：掃描版 PDF 沒有文字層，不能選取、搜尋、送到 space（掃描版也常超過 5MB 上傳不了）。
- [ ] 目錄不會標出現在讀到哪一章；PDF 沒有深色模式。
- [ ] 頁碼用 PDF 的第幾頁，不用書上印的頁碼（`getPageLabels`）；前面有序言、羅馬數字頁碼的書，「p.12」和紙本對不上。
- [ ] PDF 的縮放不記：每次打開都回到符合寬度（手機）或自動（桌機）。
- [ ] 頁面散在整個檔案裡（扁平的 page tree）的大 PDF，第一次打開要等大部分檔案下載完才畫得出第一頁：本機 1 秒內，模擬的慢網路約 3.6 秒；第二次打開走永久快取。
- [ ] PDF 的畫線是在那頁（去掉空白）的文字裡找引文來畫；文字層的順序和選取時不一樣（例如多欄排版、旁註）時找不到就不畫，右欄照樣列出、點了捲到那頁。跨頁的畫線最多畫到開始那頁之後的第二頁（`PdfReader.tsx` 的 `SPAN_PAGES`）。
- [ ] 兩台裝置同時讀同一本書，讀到哪以最後送出的為準。
- [x] 書庫的 CLI 與 connector（2026-12-05）：`think books`、`think book read`、MCP 的 `read_book` 讀得到電子書的內容。上傳書照舊只在網站。
- [ ] 伺服器讀書的內容（`read_book`、畫線找引文）：掃描的 PDF 沒有文字（`no_text`）；不是合格 XML 的 EPUB 章節，伺服器算的 CFI 可能和瀏覽器的不同，畫線在閱讀器裡找不到位置（右欄照樣列出）；讀出來的文字快取在 `FILES_DIR/books/<id>.text.json`，刪掉書後留在磁碟上。
- [ ] EPUB 的書內搜尋每次都重新讀整本書（一章一章解析），很大的書要等幾秒；結果不快取。
- [ ] EPUB 的字級用 `html { font-size: N% !important }`：書裡用 px 寫死字級的段落不會跟著變。
- [ ] EPUB 的米色、暗色主題蓋掉書裡所有文字與背景的顏色（圖片除外），彩色的字會變成一般的字；暗色時上方工具列仍是亮的。
- [ ] EPUB 的「讀到 n%」是看到的這頁的結尾（foliate-js 的算法），很短的書打開第一頁就是十幾 %；PDF 是畫面頂端。
- [ ] 固定版面的 EPUB（漫畫、繪本，`rendition:layout` 為 `pre-paginated`）會用 foliate-js 的另一種排版，沒有測過；有 DRM 的 EPUB 打不開或是亂碼。
- [ ] EPUB 的註腳照書排在章末，沒有點了跳出的小視窗。
- [ ] foliate-js 沒有穩定的 API（作者明說），版本固定在 1.0.1；升級要重看 `web/src/books/foliate-js.d.ts` 並跑 `epub-reader`、`books` e2e。

## 畫線

- [x] 畫線的 CLI 與 connector（2026-12-05）：`think highlights`、`think highlight add`、`think highlight place`，MCP 的 `add_highlights`、`add_to_space` 的 `highlight`。改、刪畫線照舊只在網站。
- [ ] 畫線不能加筆記（2026-10-31 決定先只有引文與出處）；要寫想法就在畫線卡旁邊放便利貼、用箭頭連起來。
- [ ] 手動的畫線即使選了書或文章當出處，也不會畫在書或文章上（不知道在哪裡），只列在右欄的「畫線」。
- [ ] 文章改到畫線的字不見時只顯示「原文已改」，不會自動找相近的字；引文照舊，要重畫就刪掉舊的、選新的字再畫一次。
- [ ] 在畫線卡上改顏色會先存好這張卡沒存的變更、再改畫線，其他開著的畫布最慢 10 秒才換上新顏色（和共用卡片一樣）。
- [ ] 直排的 EPUB、固定版面的 EPUB 沒有測過畫線。
- [ ] 回滾到 v17 以前的版本時，舊版新增的摘錄會在下次升級後補成畫線（`bringOverPassages`），但舊版**刪掉**的摘錄（已經是畫線的）不會跟著刪，畫線會留著，要在閱讀器裡再刪一次。
- [ ] PDF 跨頁的畫線，開始那頁的最後或下一頁開頭只對到 1–3 個字時不畫那一段（`pdf-highlights.ts` 的 `SPILL_MIN`，避免剛好一樣的字被畫到）。

## 共用卡片

- [ ] 已經存在、內容一模一樣的卡片不會自動合併成共用；只能用「加到這個 space」重新放一張。
- [ ] 訪客開著的公開 space 裡，共用卡被別的 space 改寫時，訪客看到的是「有新的變更，重新整理以查看」，不會自動換內容（為了不讓訪客分辨卡片是不是和隱藏的 space 共用）。
- [ ] 開著的畫布最慢 10 秒才換上別的 space 改的內容；同時在兩邊改同一張卡，後存的會被擋成衝突，那一邊要重新整理才會換上另一邊的內容（不會自動換，免得蓋掉還沒存的修改）。
- [ ] 開著的畫布換上別的 space 改的內容時，整個畫布的復原（undo）紀錄會清空（只清那張卡的紀錄，Excalidraw 沒有提供）。
- [ ] 從畫布標題的「編輯 space…」改名稱或公開時，`PATCH /api/spaces/<id>` 只回 space、不回 revision，畫布用 `updatedAt` 有沒有變推斷自己讓 revision 加了一（`canvas/space-save.ts`）。同時有元素在存、而兩個回應的順序和伺服器處理的順序相反時，可能誤報一次「這個 space 有新的變更」。要根治就讓 PATCH 回應帶 revision。

## 白板卡（2026-11-07）

- [ ] **不要回滾到白板卡之前的版本：** 舊版不認得 `kind: "board"`：存檔的驗證擋掉它，舊版畫布把白板卡讀成空白便利貼，一移動就存成空便利貼。真的要回滾，先刪掉所有白板卡（`think read` 找 `kind: "board"`）。
- [ ] 白板卡只在重新打開白板（或提及的查詢過期）時換上新的名稱與封面，開著的畫布不會即時跟著變。
- [ ] 從別的白板複製來、指向這個白板自己的白板卡，貼上時直接拿掉，沒有提示。

## 互動頁（2026-11-21）

- [ ] 擋不到的自我導覽：互動頁可以把**自己這個 iframe** 導到別的網址（`location = …`、點頁面裡的連結；`sandbox` 沒有辦法禁止 iframe 自己導覽）。那時框裡是別的網站，就像嵌入，只帶得走頁面自己的內容（擁有者自己放的），碰不到 Think Space 的任何東西。寫在 `skills/think-space-figures`。
- [ ] 「不能連外」的另一個縫：WebRTC 不歸 `connect-src` 管，頁面可以用 STUN（與 DNS）把一點資料送出去。CSP 有 `webrtc 'block'`，但只有認得這個指令的瀏覽器擋（Chrome 還沒有）。和自我導覽一樣只帶得走頁面自己的內容。
- [ ] 部署：Cloudflare 會在 HTML 裡插 script 的功能（Rocket Loader、email 混淆、Web Analytics 自動注入）會被互動頁的 CSP 擋下、可能弄壞頁面；這些對 `/api/pages/*` 要關著。
- [ ] 互動頁沒有刪除（和圖片、影片一樣）：刪掉卡片或改文章不刪檔案，也不讓出空間。2026-12-03 起，文章與白板在垃圾桶裡永久刪除（或 30 天到期）時，只被它們用到的圖片、影片、互動頁會一起刪（見 CLAUDE.md「垃圾桶」）；只刪卡片、改文章照舊不刪。
- [ ] 垃圾桶（2026-12-03）：永久刪除時判斷「只被它用到」只看伺服器上的內容；別的裝置上還沒存到伺服器的文章草稿（localStorage）用到同一張圖，存檔後那張圖會不見。很少見，先不處理。設定頁分類旁不顯示垃圾桶有幾筆（草圖有，先不做）；資料夾、書、畫線、卡片的刪除不進垃圾桶。
- [ ] 畫布上沒有新增互動頁的入口（只能用 CLI、connector）；文章裡的框固定 480px 高。

## 測試環境

- [x] 雲端開發環境（Playwright 內建的 Chromium 1243）跑 e2e 時，`canvas`（undo 之後）與 `images`（等不到 filechooser）在 `main` 上就會失敗，其他情境正常。`canvas` 按的是 `Meta+z`；在這個環境連 `ControlOrMeta+z` 都沒有傳到畫布，按 Excalidraw 的「復原」按鈕才有用（`shared-cards` 情境就是這樣做）。 2026-12-25 `canvas` 跑 4 次都過；`images` 剩下的偶發失敗是畫布還沒畫好就點，已修。

## 搜尋（P6）

- [ ] 每打一個字，結果清單都會被「搜尋中…」取代。狀態沒有 `aria-live`。清空搜尋框後網址仍留著 `?q=`。
- [ ] 相關度相同的結果沒有固定的次序。
- [ ] 每次存檔都重寫搜尋索引列，即使正規化後的文字沒變。
- [ ] 工具列的「搜尋」不會先確認未存的修改（修改仍會在背景送出）。
- [ ] 命中位置跨過被移除的提及時，片段會沒有高亮。
- [ ] 查詢太長時只顯示通用的錯誤訊息。
- [ ] `links-writer` 每個元素都重新準備 SQL statement。
- [ ] 文章的搜尋摘要只轉到第一個命中附近，但只在連結網址裡命中時（顯示的字裡找不到），還是會把整篇轉完再改用原文：幾 MB 的文章要零點幾秒。
- [ ] 介面改版 Task 1 之前從 `[[` 候選選的文字卡，提及裡存下的名稱可能帶 `##`、`**`（當時的標籤），搜尋摘要和標籤會照樣顯示；畫布上的提及用的是現在的名稱。重新選一次那個提及就會換掉。
- [ ] 搜尋索引的是存下的原文：文章裡的 `&` 存成 `&amp;`，搜「AT&T」找不到，標籤和摘要卻顯示「AT&T」。
- [ ] 標籤與摘要照 CommonMark 配對粗斜體與刪除線；貼著標點時，marked 有時配法不同（`web/test/markdown-text.test.ts` 的隨機文件約 5%），標籤會多或少幾個 `*`、`~`，字都一樣。
- [ ] 標籤與摘要先把提及換成名稱、拿掉變色記號，才判斷 markdown：名稱開頭像清單或標題（`[[x|- 項目]]` 在行首）時，會被當成清單或標題拿掉符號。

## 伺服器（P2、P3）

- [ ] `listElements` 沒有 `ORDER BY`，前端要自己依 fractional index 排序（目前有排）。
- [ ] 空的 PATCH 仍會更新 `updated_at`。
- [ ] 文字裡落單的 UTF-16 surrogate 會被換成 U+FFFD。
- [ ] 元素的 `data: null` 會被接受。
- [ ] 登入 session 是無狀態的：2026-11-01 加了 epoch（設定頁「帳號」的「登出所有裝置」讓全部失效），但仍無法單獨撤銷某一台。
- [ ] 部分 SQL statement 每次呼叫都重新準備。
- [ ] 缺少測試：登出、資料庫檔案重新開啟。
- [ ] `requireOwner` 定義在 `space-routes.ts`，被其他路由引用。
- [ ] `GET /api/spaces` 的 `editedAt`（封面下的「N 分鐘前更新」）每次掃整個 `elements` 表（5 萬個元素約 15ms）。資料再多時，元素加 `(space_id, updated_at)` 索引改成每個 space 查 MAX。

## Podcast 逐字稿（2026-11-02）

- [ ] 有動態插入廣告的 podcast，伺服器下載的音檔和瀏覽器播的可能不是同一份（廣告長度不同），逐字稿的時間會差一段。
- [ ] 正在編輯文章時逐字稿轉好寫進去，編輯器下一次自動存檔會 409「已在其他地方更新」，要自己合併（不會掉資料）。
- [ ] 轉文字中取消時，切段（`audioPlan` worker）不會被中斷，最多再跑 120 秒才輪到下一集。

## 部署（P8）

- [ ] Dockerfile 的 web build 階段跑完整的 `npm ci`（含原生模組編譯），只是為了 build 前端，比較慢。
- [ ] `deploy/test-image.sh` 啟動容器時沒有加 `--init`，和正式環境（compose 的 `init: true`）不完全相同。
- [ ] 效能測試裡「訪客不可比擁有者慢 20%」是在比兩個約 400ms 的平均值，在忙碌的機器上可能誤判失敗。

## 文章卡（2026-11-23）

- [ ] **不要回滾到文章卡之前的版本：** 舊版不認得 `kind: "reading"`：存檔的驗證擋掉它，舊版畫布把文章卡讀成空白便利貼，一移動就存成空便利貼。真的要回滾，先刪掉所有文章卡（`think read` 找 `kind: "reading"`）。
- [ ] 文章卡只在重新打開白板（或提及的查詢過期）時換上新的標題與說明，開著的畫布不會即時跟著變。
