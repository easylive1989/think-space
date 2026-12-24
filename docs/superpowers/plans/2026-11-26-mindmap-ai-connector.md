# 心智圖的 AI 生成與 connector：實作計畫

設計：[2026-11-26-mindmap-ai-connector-design.md](../specs/2026-11-26-mindmap-ai-connector-design.md)。每一步先寫會失敗的測試、看它失敗，再實作。

1. **shared：操作搬家**：`web/src/mindmap/tree-ops.ts` → `shared/src/mind-ops.ts`，網頁的檔案 re-export；`web/test/mind-tree-ops.test.ts` 照舊通過（不改行為）。
2. **shared：`MindDraft`**（`shared/test/mind-draft.test.ts`）：加巢狀分支（`ref`、`after`、收合的父節點打開、超過 500 個拒絕）、改字（超過上限拒絕）、搬分支（中心、自己底下拒絕）、顏色（只有主分支）、收合、中心的左右；刪分支（中心拒絕）；batch 帶每個節點的 base；錯誤時什麼都不寫。
3. **shared：`describeMindMap`**（`shared/test/mind-reading.test.ts`）：巢狀、照順序、收合的照列、截字與 `full`、孤兒掛在中心。
4. **伺服器：AI 生成**（`server/test/agent-mind.test.ts`）：心智圖不再 `wrong_board_kind`（自由白板以外的其他類型照舊）；`read_mindmap`、`add_nodes`、`update_nodes`、`delete_nodes` 寫進資料庫、版本不對整批不寫、`<selected>`、復原這次（之後沒人改過的才放回）；寫入與復原的程式從 `space-agent.ts` 抽出來共用，自由白板的測試照舊通過。
5. **伺服器：connector**（`server/test/mcp-*.test.ts`）：`create_space` 的 `kind`、`read_space` 的樹、`add_to_mindmap`、`update_mindmap`（衝突、只讀的連線）、`add_to_space` 的新訊息。
6. **網頁**：心智圖工具列的「✨ AI 生成」、手機 ⋯ 選單；面板（lazy）、選取的節點一起送、送出前存好；`onWrote` 讀進來、打開收合、選取新的、提示與復原、看改了哪裡。
7. **e2e**：新的 `agent-mindmap`；`connector`、`privacy`、`perf` 加案例。
8. **文件**：`CLAUDE.md`（心智圖一段、AI 生成一段）、`docs/connector.md`、白板類型的設計（Task 2 完成）。
9. 全部測試（含全部 e2e）、獨立 review、PR、合併。
