# 閱讀時的 space 面板（實作計畫）

設計：[2026-11-03-reading-space-panel-design.md](../specs/2026-11-03-reading-space-panel-design.md)

1. **面板狀態（TDD）**：`web/src/space-panel/panel-state.ts` 與 `web/test/space-panel-state.test.ts`：sessionStorage 的開關與 space、寬度的讀寫與限制、`panelRoute`、space 清單排序。
2. **畫布可以放進面板**：`Canvas` 加 `panel`；`CanvasLoader` 抽出載入流程給頁面與面板共用；CSS `.canvas-page.in-panel`。
3. **面板元件**：`SpacePanel`（標題列、`SpacePicker`、畫布）與分隔線，測試 `web/test/space-panel.test.tsx`（清單、新增、換 space、關閉，用假的畫布）。
4. **閱讀頁**：ArticleTop 的「Space」按鈕、面板開時收目錄與右欄、送到 space 直接進面板。
5. **電子書**：工具列的「Space」按鈕、面板與側欄、送到 space 直接進面板。
6. **e2e**：`web/e2e/scenarios/space-panel.ts`：開面板、選 space、加便利貼、送畫線、搜尋換 space、換文章面板還在、開書面板還在、窄螢幕沒有按鈕。
7. 文件：CLAUDE.md、`docs/backlog.md`（拖字進面板列為之後）。全部測試、typecheck、perf。
