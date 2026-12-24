# 0085. 一個 AI 入口：問 AI 也能提議修改正在看的文章與白板

- 狀態：採用
- 日期：2026-12-16
- 相關：設計文件 [2026-12-16-one-ai-entry-design.md](../superpowers/specs/2026-12-16-one-ai-entry-design.md)；部分取代 [0050](0050-ai-agent.md)（AI 生成的面板與按鈕）、[0060](0060-ask-ai.md)（問 AI 只能讀）；伺服器在 [#374](https://github.com/easylive1989/think-space/pull/374)

## 背景

有了全站的「問 AI」（右下角 ✨）之後，文章與白板裡的「AI 生成」按鈕和它的面板變成第二個 AI 入口：兩個對話框、兩份對話紀錄，使用者要先想「這件事該問哪一個」。開發者決定合併成一個入口（2026-12-16），版面選了「全站都是彈窗」（demo 的方案 A）。

## 決定與做法

- **只剩右下角的 ✨**（`AskLauncher` 的 `AskPage`）。文章工具列、白板「卡片」工具列、手機 ＋ 選單、心智圖與循環圖的工具列和選單裡的 AI 生成都拿掉；`web/src/ai/AgentPanel.tsx` 刪掉，提議卡與「AI 改了這些」那塊搬到 `web/src/ai/ProposalCard.tsx`（只有 `AskPage` 用，`bundle-boundaries` 檢查別頁不帶它）。
- **對話串屬於一個地方**：在文章或白板上打開、問題框上有「正在看的」標籤時，新的對話串是那篇（`article:<id>`／`space:<id>`，就是以前 AI 生成的串），AI 可以提議修改它；拿掉標籤或在其他頁開始的是全站的串（`ask:site`），只能讀。對話串照舊存在原本的 scope，不搬資料。
- **頁面把「這裡」借給對話**：文章頁、白板頁、心智圖、循環圖照舊自己掛 `useAgent`（寫入後更新畫面、鎖編輯器、差異畫面、審查列），用 `shell/ask-launch.ts` 的 `useAskPlace` 註冊 scope、id、agent、要一起送的內容（游標、選取、畫面）、送出前存檔（`beforeSend`）、看差異（`review`）。`AskPage` 用 `useAskPlaceShown` 讀它，新的對話送到這個 agent；從「之前問過的」打開別的地方的串時，`AskPage` 自己為那個地方開一個 `useAgent`。
- **等頁面讀完**（2026-12-17，開發者的要求）：在文章或白板上開始新的對話，頁面還沒借出「這裡」時不讓送出（「等這頁讀完…」），否則訊息會變成只能讀的全站對話。不能借的頁面（HTML、PDF 文章、找不到的、唯讀的白板）用 `useAskPlaceNone` 說一聲，不用等；`Here.lends` 標出可能借出的頁面（`/read/<id>`、`/s/<id>`）。
- **提議出來時彈窗自己關掉**：這個彈窗送出、在這一頁、以「等你同意的提議」結束（`done`）的訊息，關掉彈窗，頁面照原本的規則顯示差異（文章的 `ProposalReview`、四種圖的審查列、自由白板的預覽層）；按「停止」的不關。按 ✨ 回到同一串，提議卡（看差異／拒絕／套用、復原這次）在那則訊息下面。
- **編輯中出來的提議直接看差異**（2026-12-17，開發者的要求）：文章在編輯時，這一頁送出的訊息以提議結束，就存檔、離開編輯、顯示差異（`ReaderPage` 的 `openReview`），決定完回到閱讀畫面；存檔失敗留在編輯並說原因，「看差異」那條照舊在。不做一邊看提議一邊編輯。
- **伺服器**（#374）：文章與白板的 host 加上問 AI 的讀法（`agent-tools/ask-reading.ts`：範圍、@ 指定、`read_highlights`，這篇本身一定讀得到）；`within` 給所有 scope；`GET /api/ai/threads` 合併三種 scope 的對話串（最多 300 串，名稱從文章或白板讀，刪掉的標 `gone`），只有擁有者，訪客同一個 401。問 AI 的 system prompt 說要改東西時「打開那篇再問」。
- **之前問過的**列出全部的串，屬於某篇的旁邊標出名稱（已刪除的寫「已刪除」）；對話的標題列寫「在《X》」。connector 與 CLI 的提議照舊是一串，訊息寫「Claude 提出的修改」。
- **照舊**：設定的「AI 對話字級」套用到這個對話；試用版、訪客沒有入口；設定頁「AI 生成的模型」仍是屬於某篇的串用的模型。
- e2e：`agent-article`（文章、生圖、手機、HTML 文章只能問）、`agent-article-proposals`（提議的各種情況與差異畫面，從 `agent-article` 拆出來，兩個都要在 5 分鐘內跑完）、`agent-canvas`、`agent-mindmap`、`agent-loopdiagram` 與 `web/e2e/board-proposals.ts` 都從 ✨ 打開（`web/e2e/ai-dialog.ts`）；`privacy` 有 `/api/ai/threads`；`perf` 檢查心智圖與循環圖不下載對話的程式。
