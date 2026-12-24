# 0065. 全站快捷鍵

- 狀態：採用
- 日期：2026-12-05
- 相關：設計文件 [2026-12-05-keyboard-shortcuts-design.md](../superpowers/specs/2026-12-05-keyboard-shortcuts-design.md)（[#299](https://github.com/easylive1989/think-space/pull/299)，2026-12-05）

## 背景

常用的動作要能用鍵盤做。

## 決定與做法

**全站快捷鍵（2026-12-05，開發者的要求；Task 1 全站、2 收件匣、3 文件）：**
- 擁有者有 ribbon 的頁面才有（`App.tsx` 掛 `shell/ShortcutListener.tsx`，全站一個 `keydown`）；訪客沒有任何快捷鍵、不打 API。`?` 列出快捷鍵（`shell/ShortcutHelp.tsx`，lazy，原生 `<dialog>` `showModal`＋`closedby="any"`；「全站」與這一頁的）、`/` 搜尋（`openSearch()`，和 ⌘K 一樣）、`g` 再按一個鍵換頁（`i` 收件匣、`d` 文件、`b` 書庫（試用版沒有）、`w` 白板、`c` 卡片、`p` 提議、`s` 設定；1.5 秒內，`G_WAIT_MS`；經過 `mayLeave`；等第二鍵時左下角 `.key-hint` 列出去處，手機不顯示）。⌘K、⌘J 照舊。
- 規則在 `shell/shortcuts.ts`（純函式）：`keyOf`（`e.key`，不是英文字母時（注音的 ㄕ）用 `e.code`；按著 ⌘／Ctrl／Alt、Shift 加字母、`repeat`、組字中（`isComposing` 或 `keyCode` 229）都不是）、`typingIn`（`composedPath()[0]` 在輸入框、contenteditable、`select`、`[role=application|menu|listbox|combobox|textbox]`、`dialog`、`.space-panel-wrap` 裡）、有 `dialog:modal` 開著時停、`singleKeysOn`（白板 `/s/`、電子書閱讀器、`/embed/` 沒有單鍵：Excalidraw 與四種圖的鍵、書的翻頁）。頁面自己的鍵用 `useShortcuts(group, [{ key, label, run, when? }])` 掛（最後打開的頁面在最上面，說明只列 `when` 不是 false 的）。
- 收件匣（`InboxView`，只在「待處理」的清單）：焦點所在的那一條就是目前這一條（`j`／`k` 把焦點移到標題、捲進畫面，`.inbox-item:has(.inbox-title:focus-visible)` 畫藍框），其他鍵按那一條自己的按鈕（`data-key`）：`o` 閱讀、`v` 新分頁開原文、`t` 翻譯、`e` 打開「放到文件 ▾」、`s` 略過（之後焦點到下一條）、`z` 復原剛剛的略過。收件匣裡讀（`InboxArticle`）：`e`、`s`、`t`。文件（`ReaderPage`）：`e` 編輯、`[` 目錄（和 ribbon 的「文件」一樣，`togglePageSide`）、`]` 被提到、畫線與大綱、`p` 旁邊的面板、`n` 新增筆記（在這篇的資料夾）；白板清單 `n` 新增白板。頁面畫在另一頁裡面時（收件匣裡讀），`pageKeys` 用最後掛上而且有鍵的那一頁。
- 單鍵可以關（WCAG 2.1.4）：設定 › 閱讀的「單鍵快捷鍵」，存在這台裝置的 localStorage `think.singleKeys`（`off`）；組合鍵不受影響。
- e2e：`npm run e2e -w web -- shortcuts`，訪客在 `privacy`、說明面板不在首頁、畫布、文章、訪客頁下載在 `perf`。設計見 [docs/superpowers/specs/2026-12-05-keyboard-shortcuts-design.md](../superpowers/specs/2026-12-05-keyboard-shortcuts-design.md)，計畫見 [docs/superpowers/plans/2026-12-05-keyboard-shortcuts.md](../superpowers/plans/2026-12-05-keyboard-shortcuts.md)。
