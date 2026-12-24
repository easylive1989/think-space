# 類別圖的 AI 生成與 connector：實作計畫

設計：[2026-11-26-class-diagram-ai-connector-design.md](../specs/2026-11-26-class-diagram-ai-connector-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **shared：`relinkClass`**（`shared/test/class-ops.test.ts`）：改接兩端，種類、字、兩端與 `order` 留著。結果是繼承或實作自己，或和已有的重複時，什麼都不改。
2. **shared：`ClassDraft`**（`shared/test/class-draft.test.ts`）：
   - `add`：
     - `ref`、預設的種類與顏色、成員、說明。
     - 關係的預設種類是關聯，兩端、字。
     - `order` 的順序。
   - `add` 的錯誤：
     - 名稱是空的、太長、和已有的或這次的一樣。
     - 字太長、成員太多。
     - `ref` 重複、找不到。
     - 繼承自己、重複的關係、連到關係或 `chart`。
     - 兩端或字太長、超過上限。
   - `paste`：
     - Mermaid 名稱一樣的接到已有的類別，`matched` 列出它。
     - 看不懂的行、太多、沒有名稱是錯誤。
   - `update`：
     - 類別的名稱、種類、成員、說明、顏色。
     - 關係的種類、字、兩端、反轉、改接。
     - 方向。
     - 錯誤：欄位不對種類、名稱重複、自己繼承自己、改接後重複。
     - batch 帶讀到的版本。
   - `remove`：關係跟著類別刪，`chart` 不能刪。
   - 出錯時 draft 回到之前。
3. **shared：`describeClassDiagram`**（`shared/test/class-reading.test.ts`）：
   - 順序、名稱與成員拿掉跳脫。
   - 截說明與 `full`、`mentions`。
   - 畫不出來的關係不列。
   - `max` 與 `omitted`。
4. **伺服器：AI 生成**（`server/test/http-agent-classes.test.ts`）：
   - 類別圖不再 `wrong_board_kind`。
   - 四個工具寫進資料庫，版本不對整批不寫，`<selected>`。
   - 刪除碰到讀過之後被改過的，是衝突。
   - 復原這次：AI 加的類別還有別人的關係接著就留著。
5. **伺服器：connector**（`server/test/http-mcp-classes.test.ts`）：
   - `create_space` 的 `kind`、`read_space` 的格式。
   - `add_to_classdiagram`：兩種寫法、`ref`、`matched`。
   - `update_classdiagram`：衝突、只讀的連線。
   - 用錯工具時的訊息，server instructions 有類別圖。
6. **網頁**：
   - `classdiagram/agent-writes.ts`（`web/test/class-agent-writes.test.ts`）：分出新加與改了的類別、關係，以及提示的字。
   - 工具列與手機選單的「AI 生成」：
     - 面板與小框輪流開。
     - 選取的一起送，送出前存好。
     - 寫入後選取並捲到看得到，提示與復原，看改了哪裡。
7. **e2e**：
   - 新情境 `agent-classdiagram`：
     1. 工具列的「AI 生成」打開面板。選一個類別送出，AI 用 Mermaid 加上它的兩個子類別與一個介面：
        - 不用重新整理就出現。
        - 新的類別被選取，移出面板蓋住的地方。
        - 伺服器上的類別與關係都對。
        - 名稱一樣的接到已有的類別，沒有多出一個。
     2. 選取的類別有跟著訊息送出：模型收到 `<selected>`。
     3. AI 一個一個指定：加一個類別（成員、說明裡的提及），連到已有的類別（組合，兩端的多重性）。說明裡的提及點得開。
     4. AI 改：
        - 類別的名稱、種類、成員、顏色。
        - 關係的種類、字、反轉、改接。
        - 整張圖的方向。
        - 刪掉一個類別，接著它的關係一起刪。
        - 畫面都跟著變，不會跳「在別的地方改過」。
     5. 「復原這次」只放回之後沒人改過的：主人自己改過的類別留著。
     6. 面板關著時，別的分頁送的訊息：跳「AI 加了 N 個類別」，按「復原」拿掉。
     7. AI 讀了之後，主人改了同一個類別：整批不寫、提示重讀，主人的修改留著。
     8. 小框開著時打開 AI 生成：小框關掉，打的字留著；面板開著時打開小框，面板關掉。
     9. 手機：從名稱的選單打開，是底部抽屜。
     10. 訪客看公開的類別圖：沒有 AI 生成。
   - `connector`：
     - 建類別圖（`kind: "classes"`）。
     - `read_space` 讀出 `chart`、`classes`、`relations`。
     - `add_to_classdiagram`：一個一個指定，`ref` 對到 id；Mermaid 接到已有的類別（`matched`）。
     - `update_classdiagram`：改名稱、成員、關係的種類與兩端、反轉、方向；版本不對整批不寫。
     - 只讀的連線被拒絕。
     - 用錯工具時指到對的工具，什麼都不改：
       - 類別圖用 `add_to_space`、`add_to_flowchart`。
       - 流程圖與自由白板用 `add_to_classdiagram`。
   - `privacy`：訪客打類別圖的 AI API 是同一個 401（Task 6 已有）。
   - `perf`：打開類別圖不下載 AI 生成的面板。
   - `classdiagram`、`agent-flowchart`、`agent-mindmap` 照舊通過。
8. **文件**：
   - `CLAUDE.md`：類別圖一段、AI 生成一段、Claude connector 一段。
   - `docs/connector.md`、`AGENTS.md`。
   - 白板類型的設計：Task 7 完成。
9. 全部測試（含全部 e2e）、獨立 review、PR、合併。
