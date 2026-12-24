# 系統循環圖的 AI 生成與 connector：實作計畫

設計：[2026-11-26-loop-diagram-ai-connector-design.md](../specs/2026-11-26-loop-diagram-ai-connector-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **shared：`pasteLoops` 回傳 `byKey`**（`shared/test/loop-ops.test.ts`）：貼上的每個 key 對到的變數 id（新的或接到已有的），`LoopDraft.paste` 用它寫 `matched`。
2. **shared：`LoopDraft`**（`shared/test/loop-draft.test.ts`）：
   - `add`：
     - `ref`、顏色、字可以有提及。
     - 連線的預設是 ＋、沒有延遲。
     - `order` 的順序：變數照給的順序，接著是連線。
   - `add` 的錯誤：
     - 字是空的、太長、和已有的或這次的一樣（比對方式和貼上一樣）。
     - `ref` 重複、找不到。
     - 連到自己、同一個方向重複、連到連線或 `chart`。
     - 記號、顏色不對，超過上限。
   - `paste`：
     - Mermaid 字一樣的接到已有的變數，`matched` 列出它。
     - 看不懂的行、太多、兩個 key 的字一樣卻各自連線，是錯誤。
   - `update`：
     - 變數的字、顏色。
     - 連線的記號、延遲、反轉、改接。
     - `chart` 的迴路名稱與藏起：用迴路經過的連線 id 指定，不是迴路的是錯誤。
     - 錯誤：欄位不對種類、字重複、改接後連到自己或重複、`reverse` 和 `from`、`to` 一起給。
     - batch 帶讀到的版本。
   - `remove`：連線跟著變數刪，`chart` 不能刪。
   - 出錯時 draft 回到之前。
3. **shared：`describeLoopDiagram`**（`shared/test/loop-reading.test.ts`）：
   - 變數與連線的順序，截字與 `full`、`mentions`。
   - 畫不出來的連線不列。
   - 迴路：R／B、編號、名稱、藏起、經過的變數與連線。
   - `max` 與 `omitted`。
4. **伺服器：AI 生成**（`server/test/http-agent-loops.test.ts`）：
   - 系統循環圖不再 `wrong_board_kind`（CLI 照舊）。
   - 四個工具寫進資料庫，版本不對整批不寫，`<selected>`。
   - 刪除碰到讀過之後被改過的，是衝突。
   - 復原這次：AI 加的變數還有別人的連線接著就留著。
5. **伺服器：connector**（`server/test/http-mcp-loops.test.ts`）：
   - `create_space` 的 `kind`、`read_space` 的格式（含迴路）。
   - `add_to_loopdiagram`：兩種寫法、`ref`、`matched`、寫入後的迴路。
   - `update_loopdiagram`：衝突、不是迴路的連線、只讀的連線。
   - 用錯工具時的訊息，server instructions 有系統循環圖。
6. **網頁**：
   - `loopdiagram/agent-writes.ts`（`web/test/loop-agent-writes.test.ts`）：分出新加與改了的變數、連線、迴路的名稱，以及提示的字。
   - 工具列與手機選單的「AI 生成」：
     - 面板、「迴路」清單與「資訊」輪流開。
     - 選取的一起送，送出前存好。
     - 寫入後選取並捲到看得到，提示與復原，看改了哪裡。
7. **e2e**：
   - 新情境 `agent-loopdiagram`：
     1. 工具列的「AI 生成」打開面板。選一個變數送出，AI 一個一個加兩個變數與四條連線：
        - 不用重新整理就出現，畫出一個增強、一個調節迴路。
        - 新的變數被選取，移出面板蓋住的地方。
        - 伺服器上的變數與連線都對。
     2. 選取的變數有跟著訊息送出：模型收到 `<selected>`。
     3. AI 用 Mermaid 加：字一樣的接到已有的變數，沒有多出一個；多一個增強迴路，延遲畫出來。
     4. AI 改變數的字與顏色、連線的延遲與記號（長的迴路變成調節）、替迴路取名字：畫面的標記與「迴路」清單跟著變，不會跳「在別的地方改過」。「迴路」與面板輪流開。
     5. AI 刪一個變數，接著它的連線一起刪；「復原這次」放回去。
     6. 面板關著時，別的分頁送的訊息：跳「AI 加了 1 個變數、1 條連線」，按「復原」拿掉。
     7. AI 讀了之後，主人改了同一個變數：整批不寫、提示重讀，主人的修改留著。
     8. 手機：從名稱的選單打開，是底部抽屜，新的變數在抽屜上面。
     9. 訪客看公開的系統循環圖：沒有 AI 生成。
   - `connector`：
     - 建系統循環圖（`kind: "loops"`）。
     - `read_space` 讀出 `chart`、`variables`、`links`、`loops`。
     - `add_to_loopdiagram`：一個一個指定，`ref` 對到 id，回傳寫入後的迴路；同字的變數是錯誤；Mermaid 接到已有的變數（`matched`）。
     - `update_loopdiagram`：改字、顏色、記號、延遲、反轉、迴路的名稱；不是迴路的連線是錯誤；版本不對整批不寫。
     - 只讀的連線被拒絕。
     - 用錯工具時指到對的工具，什麼都不改：
       - 系統循環圖用 `add_to_space`、`update_card`、流程圖與類別圖的工具。
       - 流程圖與自由白板用系統循環圖的工具。
   - `privacy`：訪客打系統循環圖的 AI API 是同一個 401（Task 8 已有）。
   - `perf`：打開系統循環圖不下載 AI 生成的面板（Task 8 已有）。
   - `loopdiagram`、`agent-classdiagram`、`agent-flowchart`、`agent-mindmap` 照舊通過。
8. **文件**：
   - `CLAUDE.md`：系統循環圖一段、AI 生成一段、Claude connector 一段。
   - `docs/connector.md`、`AGENTS.md`。
   - 白板類型的設計：Task 9 完成。
9. 全部測試（含全部 e2e）、獨立 review、PR、合併。
