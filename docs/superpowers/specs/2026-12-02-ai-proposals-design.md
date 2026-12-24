# AI 生成：先提議，同意才套用

2026-12-02，Paul 的要求：「我希望 AI 生成，總是不要直接改文件和白板，而是將新增修改有點像 git diff 一樣呈現在畫面中讓使用者看到，使用者按了同意才 apply。」

這份取代 [AI 生成（AI Agent）](2026-11-25-ai-agent-design.md) 裡「AI 直接改伺服器上的內容，不先確認」的決定。完整的可行性分析與畫面示意在 Claude Doc「AI 生成：先預覽差異、同意才套用（可行性與設計）」與 demo（文章、自由白板、心智圖三種畫面）；這裡記下決定與 Task 1 的做法。

## 1. 決定（Paul 2026-12-02 對六題都選「照建議」）

1. **伺服器上的「提議」**：AI 的工具不寫文章或白板，寫進一份提議（`agent_proposals`）。AI 讀到的是「伺服器的內容加上還沒套用的提議」，所以同一則訊息可以接著改。使用者按「套用」時才做一次一般的、帶版本檢查的寫入，同時記下 `agent_changes`，所以「復原這次」照舊能用；「拒絕」什麼都不寫。
2. 沒有「自動套用」的開關：一律先提議。
3. 一篇文章（或一個白板）同時最多一份等待中的提議；提議還在等時再送一則訊息，AI 接著改同一份（卡片移到最新那則訊息上）。
4. 提議之後內容被改過（版本不是提議時的版本）就不能套用，標成「沒有套用」，AI 寫的內容可以複製。不做自動合併。
5. AI 跑著時文章編輯器照舊鎖住。
6. connector 與 CLI 這次不動（它們照舊直接寫，帶版本檢查）；之後可以另外加選項。
7. 自由白板第一版是整批套用或拒絕；逐項接受放在後面的 task。

## 2. Task

| Task | 內容 |
|---|---|
| 1 | 提議的資料表與 API；文章的工具改寫進提議；面板上整份「套用」「拒絕」 |
| 2 | 文章裡直接畫出差異（刪的紅字刪除線、加的綠底），一處一處接受或拒絕 |
| 3 | 五種白板的工具改寫進提議（集中在 `board-writes.ts`），整批套用或拒絕與變更清單 |
| 4 | 心智圖、流程圖、類別圖、系統循環圖在圖上標出新增、修改、刪除，可以逐個拒絕 |
| 5 | 自由白板的唯讀預覽層與標記 |
| 6 | 自由白板逐項拒絕 |
| 7 | connector 與 CLI 改現有文章、白板也走提議（Paul 2026-12-02：「cli 或 connector 都要同意，只是 cli 可以多加參數直接同意」），見第 10 節 |
| 8 | 導覽列「提議」的數量與清單頁，見第 10 節 |

一次做一個，各自可以上線。Task 1 之後，文章先提議、白板照舊直接寫，直到 Task 3。

## 3. Task 1 的做法

### 3.1 資料

`agent_proposals`（schema v51）：`id`、`scope`、`scope_id`、`job_id`（最新寫進這份提議的那則訊息，卡片畫在它上面）、`status`（`pending`、`applied`、`rejected`、`outdated`）、`base`（提議時文章的版本）、`content`（JSON；文章是 `{ before: { title, body }, after: { title, body } }`）、`places`（改了幾處）、`created_at`、`updated_at`。同一個 `scope`、`scope_id` 只能有一份 `pending`（partial unique index）。跟著訊息走：刪對話串、訊息太舊被清掉時一起刪。

幾處（`shared/src/article-diff.ts`）：內文照空行切成區塊（程式碼區塊整塊算一個），用 LCS 找出相鄰的不同區塊為一處（`articleHunks`），標題不同再加一處（`articlePlaces`）。Task 2 畫差異時用同一份。

### 3.2 伺服器

- `AgentContext.proposals`（`pending`、`put`、`outdate`、`withdraw`）：host 的工具用它讀寫這個地方等待中的提議；`AgentHost.apply(scopeId, proposal, wrote)` 做真正的寫入。
- 文章的 host（`agent-tools/article-agent.ts`）：
  - 草稿是「等待中的提議的 `after`」（提議的 `base` 等於文章現在的版本時），不然就是文章本身；`read_article` 讀草稿（有提議時帶 `proposed: true`）。
  - `edit_article`、`insert_in_article`、`set_article_title` 改草稿、存成提議（`put`），回 `{ ok, proposed, places }`，步驟寫「提議改文章 N 處」「提議在文章加一段」「提議改標題」。提議是舊版本上的就先標 `outdated` 再從文章開始；改回和文章一樣就把提議收回（`withdraw`）。
  - 文章在 AI 讀過之後被改過（版本不同）照舊回錯誤、請它重讀。
  - `apply`：文章版本要等於 `base`（不然 `changed_since`），`updateArticle` 寫入、`wrote` 記下 `agent_changes`（寫入前的標題與內文、寫入後的版本）。
  - system prompt 說明修改是提議、使用者套用才會寫進文章，回答時不要說「已經改好了」。
- `AgentJobService`：`proposal`、`applyProposal`、`rejectProposal`。有訊息在跑時 409 `ai_busy`；已經套用、拒絕或過期的 409 `proposal_closed`；套用時版本不對就標成 `outdated` 並回 409 `changed_since`。套用記在提議所屬的那則訊息上，所以 `job.changes` 多一筆、「復原這次」照舊。
- `AgentJob.proposal?: { id, status, places }`；下一則訊息的歷史用一句話告訴模型提議的下場（還沒套用、拒絕了、套用了、沒有套用）。
- API（只有擁有者：訪客不管文章存不存在同一個 401，只讀 token 的 POST 是 403）：
  - `GET /api/articles/<id>/ai/proposals/<pid>`：`{ id, status, places, base, before, after }`
  - `POST …/proposals/<pid>/apply`、`POST …/proposals/<pid>/reject`：回那則訊息（`AgentJob`）
- `GET /api/articles/<id>/ai/threads` 多帶 `waiting?: { threadId, proposal }`：這篇等待中的提議與它所在的對話串（提議是整篇文章一份，不分對話串）。
- 生圖、畫 SVG、存附件照舊馬上存成檔案（佔空間），但圖片的 markdown 在提議裡，套用後才進文章。
- 提議不進搜尋、提及、匯出：它不是文章的內容。

### 3.3 網頁

- 面板（`ai/AgentPanel.tsx`）的訊息下面是提議卡（`role="group"`，名稱「AI 的提議」）：
  - 等待中：「提議了 N 處修改，還沒有改」與「拒絕」「套用」（主要按鈕；有訊息在跑時不能按；觸控螢幕上 40px 高）。
  - 套用後：「已套用 N 處修改」「看改了哪裡」「復原這次」（原本的那一列）。
  - 拒絕後：灰字「已拒絕，沒有改」。
  - 過期：「這裡之後被改過了，這份提議沒有套用。」與「複製 AI 寫的內容」。
- 「套用」之前先把編輯器沒存的草稿存好（和送出訊息、復原一樣）；從按下到頁面換上新內容，編輯器鎖住（`agent.applying`），這段時間打不了字，所以不會被換掉。
- 面板顯示的不是提議所在的那串對話時（例如開了新對話），輸入框上面一行「另一串對話有 N 處還沒套用的提議。」與「看提議」（切到那一串）。套用後頁面照原本 AI 寫入的流程換上新內容、標出改了的段落。
- 面板關著而有提議在等時，文章上方一列「AI 提議了 N 處修改，還沒有改這篇」與「看提議」（打開面板、切到提議所在的那串對話）。
- 空對話的說明改成「它先提議，你按『套用』才會改」。

## 4. e2e（Paul 2026-12-02 確認）

`agent-article` 新增：

1. 送出後文章沒變（畫面與伺服器），面板有提議卡，沒有「復原這次」
2. 「套用」：寫進伺服器，頁面自己換上新內容並標出
3. 套用後「復原這次」
4. 「拒絕」：什麼都沒寫
5. 同一則訊息裡 AI 讀得到自己剛提議的內容
6. 提議還在等時再送一則：同一份提議、一張卡、兩處修改
7. 擁有者先改了文章再按套用：沒有套用、自己的修改還在、可以複製 AI 寫的內容；下一則訊息從現在的文章提議
8. 重新整理後還在（面板關著時文章上方有一列）、另一個分頁也看得到；另一個分頁套用後這邊再按不會寫第二次
9. 提議裡的字搜不到、提議裡的提及不算「被提到」，套用後才有
10. 「停止」之後已經提議的留著
11. 生圖：套用後圖才在文章裡
12. 手機：提議卡在抽屜裡，「套用」夠大

原本的 A2、A3、A6、A7、B18–B24 改成先套用。`privacy`：訪客對提議的讀取、套用、拒絕同一個 401（不管文章存不存在），提議的內容不出現在任何回應。`export`：zip 裡沒有提議的內容。`ai-providers`：GPT 在文章上也是先提議。

## 5. Task 2 的做法：文章裡直接畫出差異，一處一處決定

- **畫面**（`web/src/ai/ProposalReview.tsx`，lazy；邏輯在 `ai/proposal-review.ts`）：有等待中的提議時，閱讀檢視換成差異畫面：沒動的區塊照舊，每一處是一個框（`<section>`，名稱「第 N 處：修改／新增／刪除」），要拿掉的在 `<del>`（紅底、刪除線、前面一個 −），要加上的在 `<ins>`（綠底、前面一個 +），不只靠顏色；標題的修改是第 1 處。改了的區塊裡，變動的字用 CSS Custom Highlight API 再標深一點（`changedWords`：中文一字一個、英文一個字一個的 LCS；整段重寫或太長就不標）。上方固定一列：「AI 提議了 N 處修改」、↑ ↓（在各處之間移動，焦點跟著）、「稍後再看」「全部拒絕」「全部套用」（有幾處決定過之後是「拒絕其餘 N 處」「套用其餘 N 處」）。
- **什麼時候打開**：這一頁送出的訊息以提議結束時自己打開（編輯中不打斷，按「完成」後出現）；面板提議卡的「看差異」（編輯中會先存好、離開編輯）；面板關著時文章上方那一列的「看差異」。重新整理後不自己打開。
- **決定**：每一處「接受」「拒絕」只記在這一頁（可以「改回未決定」），**全部決定完才寫一次**：都拒絕就是拒絕；不然 `POST …/proposals/<pid>/apply` 帶 `{ only: { title, hunks }, seen }`。所以還是一次寫入、一筆 `agent_changes`、「復原這次」放回整篇。
- **伺服器**：`apply` 的 body 可以帶 `only`（標題要不要、內文第幾處，`articleHunks` 的順序）與 `seen`（讀到的 `updatedAt`；提議之後又被 AI 改過就 409 `proposal_changed`、什麼都不寫）。`shared/src/article-diff.ts` 的 `articlePicked(before, after, pick)` 用兩邊的區塊拼出「只套用挑中的幾處」的文章（沒動的區塊照原文，行尾空白留著）。全部挑中等於整份套用；一處都沒有就是拒絕。只套用一部分時提議存成 `applied`，`content.after` 是實際寫入的內容、`places` 是套用了幾處、`content.declined` 是沒套用的幾處（`AgentProposalView.declined`），面板寫「已套用 N 處修改，拒絕 M 處」，下一則訊息的歷史也這樣告訴模型。
- 看差異時文章在別處被改過：按下去 409 `changed_since`，提議標成沒有套用，頁面上方說「這篇之後被改過了，這份提議沒有套用」。這一頁已經知道版本不同時，差異畫面只能看、沒有接受與拒絕。
- 差異畫面裡程式碼不上色、公式顯示原文（先不載入那兩個套件）。

e2e（`agent-article`，Paul 2026-12-02）：D1 提議後文章換成差異畫面、伺服器沒變；D2、D3、D6 一處一處決定（含改回未決定、單獨拒絕標題、套用其餘），全部決定完才寫、只寫接受的，「復原這次」放回原文；D4 全部拒絕；D5 稍後再看、兩個「看差異」、重新整理；D7 別處改過；D8 ↑↓ 與手機；D9 編輯中從面板打開。

## 6. Task 3 的做法：五種白板先提議，整批套用或拒絕

- **提議的內容**（`agent-tools/board-writes.ts` 的 `BoardProposal`）：`batches`（AI 依序做的每一次寫入）、`before`／`after`（它碰到的每個元素在白板上現在的樣子與提議後的樣子，`null` 是沒有）、`versions`（第一次碰到時元素在白板上的版本，新的是 0）。`places` 是真的會變的元素數（加了又刪、改回原樣的不算；變成 0 就收回提議）。
- **不寫入但照樣檢查**：每個工具照舊用各自的 draft 做出一次 atomic 的存檔，但在一個會被取消的 transaction 裡做（`onProposed`：先把等待中的提議的 `batches` 重放一次，再做這次的存檔，最後整個 rollback）。所以白板的規則、版本衝突、伺服器補上的內容都和真的寫入一樣，AI 讀到的（`read_*`、開頭的選取）是「含提議的白板」，工具的回答多帶 `proposed: true`，步驟寫「提議加 3 個節點」。
- **過期**：重放時有一批套不上（提議碰到的元素之後被改過）就把提議標成 `outdated`，AI 從白板現在的樣子重新提議。沒碰到的元素被改不影響。
- **套用**（`applyBoard`，`space-agent.ts` 的 `apply`）：把 `after` 合成一次 atomic 的存檔，`base` 是 `versions`；有衝突就是 `changed_since`、什麼都不寫、提議標成沒有套用。自由白板新加的元素排到白板現在所有元素之上（`onTop`）。寫入前的樣子記成一筆 `agent_changes`，所以「復原這次」照舊（一則訊息一筆）。
- **API**：和文章同一組路由（`/api/spaces/<id>/ai/proposals/<pid>`、`…/apply`、`…/reject`），`GET` 回 `{ id, status, places, base, updatedAt, before, after, versions }`（不回 `batches`）；`GET …/ai/threads` 的 `waiting` 照舊。白板的 `apply` 不收 `only`（Task 6）。
- **網頁**：面板的提議卡多一份變更清單（`shared/src/board-proposal.ts` 的 `boardChanges`：新增、修改、刪除各一列，前面有 + ~ − 與文字，同樣的併成「× N」，最多列 12 項；沒有字的連線寫「連線：甲 → 乙」），「套用」前先把白板沒存的變更存好；過期的可以「複製 AI 寫的內容」（新增與修改的字，一行一個）。面板關著而有提議在等時，白板上方一列「AI 提議了 N 處修改，還沒有改這個白板」與「看提議」（五種白板都有，重新整理後還在）。套用後照原本 AI 寫入的流程讀進來、選取新加的。
- **Review 之後**：套用後如果有節點或連線指到（`parent`、`from`、`to`）不在的元素，而且是這次造成的（提議連到的節點之後被刪了，或提議刪掉的節點之後被別人連上），一樣是 `changed_since`、什麼都不寫（`endsGone`）。幾處與清單不算「只是被箭頭綁上」的元素（Excalidraw 的 `boundElements`，`showsChange`）。白板的 `apply` 帶 `only` 是 400。收回提議（變成 0 處）時 AI 記得的版本回到白板現在的。別的分頁很晚才套用的提議也會讀進來。
- 在圖上直接標出差異是 Task 4（四種圖）與 Task 5（自由白板）。

e2e（Paul 2026-12-02）：`web/e2e/board-proposals.ts` 的 `boardProposalCases` 在 `agent-canvas`、`agent-mindmap`、`agent-flowchart`、`agent-classdiagram`、`agent-loopdiagram` 各跑一次：送出後白板沒變、卡片列出變更；拒絕；再送一則接著同一份；面板關著時的提示與重新整理；套用與復原這次；提議碰到的元素被改過就不套用、沒碰到的不影響。原本的案例改成先套用。`privacy`：訪客對白板提議的讀取、套用、拒絕同一個 401。

## 7. Task 4 的做法：四種圖在圖上標出差異，逐個拒絕

心智圖、流程圖、類別圖、系統循環圖（自由白板是 Task 5、6）。

- **畫成提議後的樣子**（`web/src/diagram/board-review.ts`）：看提議時，圖用「白板現在的元素加上提議」來畫（`reviewItems`：新增與修改的照提議後的樣子，要刪除的留在圖上），排版照舊由各自的 layout 算；心智圖收合的分支全部展開，系統循環圖的迴路照提議後的連線重新找。這時圖唯讀：不能選取、打字、拖拉，工具列與手機的底部列藏起來，白板本身（`doc`）沒有變，別處的修改照舊合併進來。
- **標記**：四個 view 都不知道提議。每個節點與連線本來就帶 id（`data-node`、`data-link`、心智圖的 `data-id`），所以標記是一份照提議產生的樣式表（`reviewCss`，放在審查列裡的 `<style>`，id 只收 `[\w-]`）：新增綠框與 +、修改黃框與 ~、刪除紅框、刪除線與 −（連線是同色加粗，刪除的是虛線），拒絕的變淡，正在看的那一處外面一圈藍。不只靠顏色。
- **審查列**（`diagram/use-diagram-agent.tsx`，圖的上方，`role="region"`、名稱「AI 的提議」）：「AI 提議了 N 處修改」、↑ ↓、「第 i／N 處：＋ 新增 …」（`aria-live`）、「拒絕這一處」／「改回要套用」、「稍後再看」「全部拒絕」「全部套用」（有拒絕的之後是「套用其餘 N 處」）。↑ ↓ 與點圖上有標記的節點或連線都會換到那一處並捲進畫面。
- **什麼時候打開**：這一頁送的訊息以提議結束時自己打開；面板提議卡的「看差異」；面板關著時那一列提示的「看差異」。重新整理後不自己打開。提議被決定、AI 又跑起來時關掉。面板可以同時開著，卡片上的「套用」「拒絕」照舊。
- **逐個拒絕**：拒絕只記在這一頁，按「套用其餘」才寫一次：`POST …/proposals/<pid>/apply` 帶 `{ only: { declined: [元素 id] }, seen }`（白板只收 `declined`，文章只收 `title`、`hunks`，不然 400；`seen` 不是提議現在的 `updatedAt` 是 409 `proposal_changed`）。不能單獨存在的一起拒絕（`shared/src/board-proposal.ts` 的 `declinedWith`，畫面與伺服器用同一個）：拒絕新增的節點，連到它的連線、它的子節點（以及原本被改去接它的連線）一起留在原樣；拒絕「刪除一條連線」，它接著的節點也不刪。伺服器把被拒絕的元素換回 `before` 再照 Task 3 的 `applyBoard` 做一次 atomic 的存檔，所以還是一筆 `agent_changes`、「復原這次」放回全部；提議存成 `applied`，`places` 是套用的幾處、`declined` 是拒絕的幾處（面板寫「已套用 N 處修改，拒絕 M 處」）。全部拒絕就是拒絕。
- **Review 之後**：看提議時真的不能改白板：複製、剪下、貼上不會落到後面的白板（`window` 的 capture 擋掉，輸入框自己的照舊），類別的小框、空白圖的「新增」、手機名稱選單裡的編輯項都藏起來；從「看差異」進來先結束打字並存好（和送出訊息一樣）；`Esc` 等於「稍後再看」。心智圖只留下一部分的搬移會繞成圈時，圈上另一個搬移也一起拒絕（`declinedWith`）。（自由白板的逐個拒絕在第 9 節。）
- 套用時白板被改過：409 `changed_since`，審查列關掉，上方說「這個白板之後被改過了，這份提議沒有套用。」

e2e（Paul 2026-12-02）：`board-proposals.ts` 的 `diagramReviewCases` 在 `agent-mindmap`、`agent-flowchart`、`agent-classdiagram`、`agent-loopdiagram` 各跑一次：R1 畫成提議後的樣子、有標記與記號、伺服器沒變、沒有工具列；R2 ↑↓ 與點節點；R3 拒絕一個新增的節點連同它的連線或子節點、改回；R4 套用其餘與復原這次；R5 稍後再看、看差異、全部拒絕；R6 別處改過；R7 手機寬度。

## 8. Task 5 的做法：自由白板的唯讀預覽層與標記

自由白板的提議畫在**另一個** Excalidraw 上，蓋在白板上面；白板自己的畫布原封不動。

- **為什麼不直接改畫面上的白板**：白板的 scene 就是存檔的來源（`save-queue` 看 scene 的變化），把提議的元素放進去再拿出來，只要有一個地方漏掉（離開頁面的存檔、別處的修改讀進來、復原紀錄），提議就會被當成使用者的修改存進伺服器。預覽層和白板的 scene 完全分開，這件事就不可能發生。
- **預覽層**（`web/src/canvas/ProposalPreview.tsx`，規則在 `canvas/proposal-preview.ts` 的 `proposalPreview`，`web/test/proposal-preview.test.ts`）：`viewModeEnabled` 的 Excalidraw，一開始在白板現在看的位置與縮放。場景是打開提議那一刻白板上的元素，加上提議的 `after`（`fromRecord`，所以便利貼的字、圖片、白板卡、文章卡照白板上的樣子畫，一律唯讀、點了不打開任何東西）；要刪的留著、畫成 35% 透明。打開之後白板又被改的不跟（套用時伺服器會比對版本）。
- **標記**是預覽場景裡的元素（跟著平移縮放）：每個變更外面一個圓角框（新增綠、修改黃、刪除紅虛線，顏色讀 `styles.css` 的 `--ok`、`--warn`、`--danger`）加左上角的圓形記號 `+`、`~`、`−`（不只靠顏色）；正在看的那一處框線加粗並捲進畫面。線與箭頭的框照它的點算。圖形和它裡面的字同一種變更時只畫一個框（審查列照舊一處一處數）。
- **審查列**和四種圖共用（`web/src/ai/use-board-review.tsx` 的 `useBoardReview`，從 `use-diagram-agent.tsx` 搬出來）：↑ ↓、「第 i／N 處」、「稍後再看」「全部拒絕」「全部套用」。自由白板的「拒絕這一處」是 Task 6（第 9 節）。點預覽裡有標記的元素就看那一處（`markAt`，拖曳平移不算）。
- **看提議時**：白板自己的畫布、工具列、資訊面板都藏起來（`.canvas-page.reviewing`，`visibility: hidden`，所以也按不到、Tab 不到）；AI 面板、提示與「有新的變更」照舊。打開前先結束卡片的編輯並存好。這一頁送的訊息以提議結束時自己打開；其他從提議卡或白板上方提示的「看差異」。`Esc` 等於「稍後再看」。套用後白板照舊自己讀進新的元素。
- e2e（`agent-canvas` 的第 15 段）：P1 預覽畫出提議後的白板（新增、修改、要刪的都在）、白板與工具列藏起來；P2 ↑ ↓ 與點卡片；P3 在預覽裡捲動、按鍵、複製貼上都不存任何東西；P4「稍後再看」、`Esc`、提議卡的「看差異」；P5 面板關著時提示的「看差異」、「全部拒絕」；P6「全部套用」與「復原這次」；P7 看的時候白板被改過，套用不寫入；P8 手機寬度。五種白板共用的 `boardProposalCases` 也照預覽走一次。
- **Review 之後**：看提議時底下的白板除了看不到，也碰不到：不在白名單的子元素設 `inert`（Excalidraw 的工具按鈕自己寫了 `visibility: visible`，光靠 CSS 藏不住，Tab 得到），進預覽時結束卡片的編輯、拿掉焦點；在預覽上雙擊不會讓白板的卡片進入編輯；按預覽自己的縮放鈕不算點到標記。離開預覽時白板移到預覽最後看的位置與縮放（剛看的那一處就在眼前）。

## 9. Task 6 的做法：自由白板逐個拒絕

和四種圖同一條路：審查列的「拒絕這一處」只記在這一頁，套用時 `POST …/apply` 帶 `{ only: { declined: [id] }, seen }`，伺服器把拒絕的換回原樣再做一次 atomic 的存檔（以前自由白板帶 `declined` 是 409 `wrong_board_kind`）。

- **不能單獨存在的一起拒絕**（`shared/src/board-proposal.ts` 的 `declinedWith`，`pointsAt` 多認自由白板的關係）：箭頭兩端綁的元素（`startBinding`、`endBinding`）、字所在的圖形或箭頭（`containerId`）、元素所在的框（`frameId`）。所以拒絕新增一個圖形，綁到它的新箭頭、它裡面的字、放進它（框）的元素一起拒絕；反過來，拒絕刪一條箭頭或一段字，它綁的圖形也留著。
- **`boundElements` 跟著實際留下的走**（`withoutDeclined`）：元素上列的「誰綁著我」拿掉不在的（沒加成的箭頭、刪掉的字），補回因為拒絕刪除而留下的；整理後和白板上一樣的元素就不算變更（不出現在「已套用 N 處」裡）。
- **預覽**：拒絕的那一處標記變淡（30%）；拒絕新增的元素本身也變淡，拒絕刪除的恢復成不透明；修改的照提議畫（審查列寫「（已拒絕）」）。「改回要套用」照四種圖的規則（`reopened`）。
- e2e（`agent-canvas`）：P9 拒絕一張新卡片，連到它的箭頭一起拒絕（「套用其餘 1 處」）、改回、再拒絕、套用其餘；提議卡寫「已套用 1 處修改，拒絕 2 處」；伺服器只有留下的那張、沒有箭頭；「復原這次」。伺服器測試在 `http-agent-space.test.ts`（部分套用、全部拒絕就是拒絕）。
- **Review 之後**：為彼此畫的東西一起決定（`declinedWith`）：圖形與它裡面的字是一組（拒絕其中一個，另一個也拒絕；拒絕刪圖形，它的字也留著）；圖形被搬動時，照新位置畫的箭頭跟著它（拒絕搬動，改了路線的箭頭與接到它的新箭頭一起拒絕；拒絕箭頭改路線，圖形也不搬；只拒絕新箭頭不影響搬動）。`boundElements` 改成照最後真的綁著的重算（`withoutDeclined`）：提議裡的元素只列還在、而且綁著它的（箭頭加到一個自己的修改被拒絕的圖形上，圖形照樣列出這條箭頭；箭頭改接被拒絕時，新的那端不再列它），提議沒碰的照原樣；沒有清單（`null`）當成空的；和白板上列的是同一批時用白板上的寫法，所以沒變的元素不會被寫入（版本不變）。預覽裡拒絕刪除的元素回到它原本的透明度。


## 10. Task 7、8 的做法：connector 與 CLI 也要同意，導覽列的「提議」

Paul 2026-12-02：「connector 如果也要同意，那要怎麼做」「cli 或 connector 都要同意，只是 cli 可以多加參數直接同意」，範圍與 e2e 案例他回「ok」。

**範圍。** 改**現有的**文章（標題、內文）與白板（五種：加、改元素）變成提議；新的東西照舊直接做（新筆記、新白板、存網址、收件匣、上傳圖片與互動頁、資料夾、搬資料夾、來源網址等），所以每日新聞的腳本不受影響。沒有做成提議的：HTML 文章的內文（沒有差異畫面，照舊直接寫）、`think article translation set`、`think card place|unshare`、整個刪除（CLI 的 `think delete`、`think article delete` 等）。用 connector 新建白板再往裡面加東西，會是一個空白板加一份提議。

**誰要同意。**
- `/mcp` 的 OAuth 連線（Claude、ChatGPT、本機的程式）：一律提議，沒有開關，AI 不能自己同意。來源的名稱照 redirect URI（`domain/oauth.ts` 的 `appNameOf`：Claude、ChatGPT，其他用它註冊的名字）。
- `/mcp` 用 API token（含 `THINK_API_TOKEN`）：提議，來源「API token」；請求帶 header `x-think-apply: yes` 就直接寫（給腳本）。
- REST（`/api/*`）：只有帶 header `x-think-propose: yes` 的請求才提議（來源「CLI」），所以網站自己與以前的腳本照舊。CLI 預設帶這個 header；`--yes`（放哪裡都行）或環境變數 `THINK_YES=1` 不帶，直接寫。

**做法：外面來的寫入是一則沒有字的「訊息」。** `agent_jobs.source`（schema v52）：來源的名稱；有它的訊息沒有使用者的字、不送進模型（`agentTurnsOf` 跳過）。`AgentJobService.outside(scope, id, source)` 給一個只有 `proposals` 的 `AgentContext`：第一次 `put` 時在那個文章或白板開一串標題是來源名稱的對話串、加一則 `status: "done"` 的訊息，提議掛在它上面。所以面板的提議卡、文章上方那一列、差異畫面、套用、拒絕、逐處決定、「復原這次」全部照舊，不用另一套。
- 同一個來源再寫，接著改同一份提議（和 AI 生成接著改一樣）。
- 那裡有 AI 生成的訊息在跑：`ai_busy`。那裡有**別人的**提議在等（AI 生成的，或另一個來源的）：`proposal_waiting`（connector 是工具的拒絕訊息，REST 是 409），什麼都不寫。
- `application/outside-writes.ts` 的 `OutsideWrites`：`saveBoard`（沿用 `board-writes.ts` 的 `writeBoard`，在會 rollback 的 transaction 裡真的存一次，規則與版本檢查照舊）、`editArticle`（帶 `base`，版本不對是衝突；`before`／`after` 與 AI 生成同一個格式）、`board`／`article`（讀到的是含提議的樣子，帶 `proposed: true`）。
- connector 的工具回答最前面多 `{ proposed: true, proposal: { places, url }, note }`，`note` 請它把網址給使用者；server instructions 也寫明。`read_space`、`read_article` 讀到含提議的內容，所以可以一步一步接著做。
- REST：`PUT /api/spaces/<id>/elements`、`PATCH /api/articles/<id>`（有 `title` 或 `body`）帶 header 時回 202 與 `proposed: { id, places }`；`GET` 帶 header 讀到含提議的。CLI 把 `proposed: { places, url }` 放在輸出的 JSON 最前面，stderr 寫「還沒有寫入：已提出 N 處修改的提議，到 <網址> …（加 --yes 直接寫入）」，exit code 0。

**Task 8：等你同意的清單。** `GET /api/proposals`（只有擁有者，訪客同一個 401）→ `{ waiting: WaitingProposal[] }`：每份等待中的提議在哪篇文章或哪個白板、幾處、誰提的（沒有 `source` 是 AI 生成）、什麼時候；刪掉的文章或白板、文章已經改過（過期）的不列。網頁 `shell/proposals.ts`：ribbon 在閒下來、切回分頁、每 60 秒讀一次，套用或拒絕後馬上讀。有東西在等時 ribbon 多一個「提議」（帶數量；手機在 header 的 icon），連到 `/proposals`（`pages/ProposalsPage.tsx`，lazy）：一列一份，點了到那篇文章或那個白板，在那裡看差異、決定。文章上方那一列、白板的提示與審查列寫出是誰（「Claude 提議了 2 處修改…」），面板裡那則訊息寫「Claude 提出的修改」。試用版沒有。

**e2e。** `connector`（`proposals`：文章、接著改、別人的提議在等時被拒絕、導覽列與清單、逐處決定與復原、過期、自由白板、心智圖；其餘的案例由測試在每次寫入後替擁有者套用）、`cli`（`proposing`：`think article update`、`think apply` 有沒有 `--yes`）、`privacy`（`/api/proposals`）。
