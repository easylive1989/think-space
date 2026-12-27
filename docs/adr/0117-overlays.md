# 0117. 浮層的打開與收起，與站上自己的確認框

- 狀態：採用
- 日期：2026-12-27
- 相關：[設計文件](../superpowers/specs/2026-12-27-transitions-design.md)、[0115](0115-page-transitions.md)

## 背景

對話框、選單、通知有的打開時有動作、有的沒有，收起時全部是瞬間消失；刪除前問的是瀏覽器的 `confirm`，樣子和網站無關，也沒辦法加動作。

## 決定與做法

- **打開**：對話框與通知從下方 8px 浮上，選單從按鈕展開，手機的底部面板從下緣滑上，時間用 `--motion-overlay`。全部寫在 `styles.css` 的 `prefers-reduced-motion: no-preference` 裡。
- **收起時留下的是一張圖**：`ref={leaving}`（`ui/leaving.ts`）在元素被 React 拿掉的那一刻複製一份、淡出 110 毫秒後移除。原本的東西立刻就不在 DOM 裡，鍵盤、報讀軟體與下一次點擊都不用等動畫，元件也不用多一個「正在關閉」的狀態。複製品是 `inert`、`aria-hidden`，內容超過 1500 個元素就不做。
- **手機的抽屜**（訂閱、目錄、右欄、書的目錄與側欄）用 0115 的 `change("drawer", …)`，從自己的邊滑入滑出。
- **刪除前的確認**一律用 `ui/confirm.tsx` 的 `confirmFirst(問題, 按鈕的字)`，回傳 Promise；焦點在「取消」，Esc 與點外面都是取消，按鍵不會傳到底下的白板。關閉分頁時的確認仍是瀏覽器的，網頁不能換掉它。
- **沒有做**：把舊的 `.modal-backdrop` 改成原生 `<dialog>`。它們的動作已經和 `<dialog>` 一樣，改寫只換內部結構，留到各自要改時再做。
- 測試：`confirm.test.tsx`；e2e `overlays`。e2e 回答確認框用 `assert.ts` 的 `answer()`。
