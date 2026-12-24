# 全站快捷鍵：實作計畫

設計見 [../specs/2026-12-05-keyboard-shortcuts-design.md](../specs/2026-12-05-keyboard-shortcuts-design.md)。三個 Task，各一個 PR，每個都先寫會失敗的單元測試與 e2e（`npm run e2e -w web -- shortcuts`）再實作。

## Task 1 全站

1. `web/src/shell/shortcuts.ts`（純函式）：`keyOf`（`e.key`，不是英文時用 `e.code`；有 ⌘／Ctrl／Alt、Shift 加字母、組字中、`repeat` 是 null）、`typingIn`（輸入框、contenteditable、`select`、`[role=application|menu|listbox|combobox|textbox]`、`dialog`、`.space-panel-wrap`）、`singleKeysOn`（路徑：白板、書的閱讀器、內嵌白板沒有）、`GOTO` 與 `gotoTargets`（試用版沒有書庫）、`readSingleKeys`／`saveSingleKeys`（localStorage `think.singleKeys`）、頁面的 `useShortcuts`（一個堆疊，最上面的是這一頁）。
2. `web/src/shell/Shortcuts.tsx`：全站一個 `keydown`（window），`g` 的兩段鍵（1.5 秒）與左下角的提示、`/` → `openSearch()`、`?` → lazy 的 `ShortcutHelp.tsx`（原生 `<dialog>` `showModal`、`closedby="any"`）；換頁經過 `mayLeave`。`App.tsx` 在有 ribbon 時掛上。
3. 設定 › 閱讀：「單鍵快捷鍵」開關。
4. i18n（`zh-Hant.ts`、`en.ts`）、`styles.css`（`.key-hint`、`.shortcut-help`、`kbd`）。
5. e2e `shortcuts` 的 Task 1 案例、`privacy` 的訪客案例；`bundle-boundaries` 加上說明面板不在首頁的 bundle。

## Task 2 收件匣

`InboxView` 掛 `j k o v t e s z`（焦點就是目前這一條；`e` 打開 `KeepMenu`，要讓它能從外面打開）；`InboxArticle` 掛 `e s t`。

## Task 3 文件

`ReaderPage` 掛 `e [ ] p n`；白板清單掛 `n`。
