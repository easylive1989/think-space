# 流程圖的 AI 生成與 connector：實作計畫

設計：[2026-11-26-flowchart-ai-connector-design.md](../specs/2026-11-26-flowchart-ai-connector-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **shared：`relinkFlow`**（`shared/test/flow-ops.test.ts`）：改接兩端、字與 `order` 留著；同一個節點、重複的線不改。
2. **shared：`FlowDraft`**（`shared/test/flow-draft.test.ts`）：
   - `add`：`ref`、預設的圖形、顏色；從判斷出去的線沒給字時依序是「是」「否」，`""` 不寫字；插在線上（字留在前段、主流程直的、同一條線插好幾個照順序、插進去的判斷的新線是「是」）；`order` 的順序（節點、插入的線、`links`）。
   - `add` 的錯誤：空字、字太長、`ref` 重複、找不到、自己連自己、重複的線、連到線或 `chart`、超過上限。
   - `paste`：Mermaid 與一行一步、`after` 的三種放法（插在中間、接在後面、自己一塊）、`ref` 是 Mermaid 的 id；看不懂的行、太多、沒有字是錯誤。
   - `update`：節點的字、圖形、顏色；線的字、反轉、改接；方向；欄位不對種類、反轉撞到已有的線、改接撞到重複是錯誤；batch 帶讀到的版本。
   - `remove`：接起來的規則、`chart` 不能刪。
   - 出錯時 draft 回到之前、什麼都不寫。
3. **shared：`describeFlowChart`**（`shared/test/flow-reading.test.ts`）：順著線走的順序、主流程先、線照起點的順序、截字與 `full`、`label` 拿掉跳脫、`from`、`max` 與 `omitted`、一端不在的線不列。
4. **伺服器：AI 生成**（`server/test/http-agent-flow.test.ts`）：
   - 流程圖不再 `wrong_board_kind`。
   - 四個工具寫進資料庫、版本不對整批不寫、`<selected>`。
   - 刪除碰到讀過之後被改過的是衝突。
   - 復原這次：之後沒人改過的才放回；AI 加的節點還有別人的線接著就留著。
5. **伺服器：connector**（`server/test/http-mcp-flow.test.ts`）：
   - `create_space` 的 `kind`、`read_space` 的格式。
   - `add_to_flowchart`（兩種寫法、`ref`）、`update_flowchart`（衝突、只讀的連線）。
   - 用錯工具時的訊息；server instructions 有流程圖。
6. **網頁**：
   - 把心智圖的 AI 生成接法抽成 `diagram/use-diagram-agent.tsx`，心智圖的單元測試與 `agent-mindmap` e2e 照舊通過。
   - `flowchart/agent-writes.ts`（`web/test/flow-agent-writes.test.ts`）：分出新加與改了的節點、連線，提示的字。
   - 流程圖的工具列與手機選單的「AI 生成」、面板、選取的一起送、送出前存好、寫入後選取與捲動、提示與復原、看改了哪裡。
7. **e2e**（給 Paul 確認的清單）：
   - 新情境 `agent-flowchart`：
     1. 工具列的「AI 生成」打開面板。選一個步驟送出，AI 用 Mermaid 在它後面接上一段：一個判斷，兩條分支「是」「否」。不用重新整理就出現；新的步驟被選取，移出面板蓋住的地方；伺服器上的節點與連線都對。
     2. 選取的步驟有跟著訊息送出：模型收到 `<selected>`。
     3. AI 一個一個指定：在已有的一條線上插入一步（線上的字留在前面那段，主流程還是直的），再從判斷拉一條線回到前面的步驟（迴圈）。
     4. AI 改：步驟的字、圖形、顏色；線的字、反轉、改接到別的步驟；整張圖的方向（上到下改成左到右）；刪掉中間一步（前後接起來）。畫面都跟著變，不會跳「在別的地方改過」。
     5. 「復原這次」只放回之後沒人改過的：主人自己改過的步驟留著。
     6. 面板關著時，別的分頁送的訊息：跳「AI 加了 N 個步驟」；按「復原」拿掉。
     7. AI 讀了之後，主人改了同一步：整批不寫、提示重讀，主人的修改留著。
     8. 手機：從名稱的選單打開，是底部抽屜；新的步驟在抽屜上面看得到。
     9. 訪客看公開的流程圖：沒有 AI 生成。
   - `connector`：
     - 建流程圖（`kind: "flowchart"`）。
     - `read_space` 讀出 `chart`、`nodes`、`links`。
     - `add_to_flowchart`：一個一個指定與 Mermaid，`ref` 對到 id。
     - `update_flowchart`：改字、線的字、反轉、方向；版本不對整批不寫。
     - 只讀的連線被拒絕。
     - 用錯工具時指到對的工具，什麼都不改：流程圖用 `add_to_space`、`update_card`、`add_to_mindmap`；心智圖與自由白板用 `add_to_flowchart`。
   - `privacy`：訪客打公開、隱藏、不存在的流程圖的 AI API，都是同一個 401。
   - `perf`：打開流程圖不下載 AI 生成的面板。
8. **文件**：
   - `CLAUDE.md`：流程圖一段、AI 生成一段、Claude connector 一段。
   - `docs/connector.md`。
   - `AGENTS.md`。
   - 白板類型的設計：Task 5 完成。
9. 全部測試（含全部 e2e）、獨立 review、PR、合併。
