---
name: think-space-web
description: Think Space 網頁（web/）用瀏覽器原生功能的寫法，整理自 Google Chrome 的 Modern Web Guidance：對話框與浮層（dialog、popover、closedby）、選單與分頁的鍵盤、注音等輸入法按 Enter、表單驗證與錯誤、動畫與減少動態效果、收合內容、捲動、效能（長清單、長工作）、文字排版、安全。寫或改 web/src 的互動、元件行為、CSS 動畫時先讀；長相（字級、class）看 think-space-ui。
---

# Think Space 的前端寫法（整理自 Modern Web Guidance）

[Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance-src) 是 Chrome、Edge、Firefox、MDN 一起維護的通用指引，教 AI 用現代的瀏覽器原生功能、不要寫舊式的 JS。這裡挑出對這個網站有用的部分，改寫成這個網站的做法（用到的檔案、已有的元件）。原文以 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) 授權，這份是修改過的版本。**長什麼樣子**（字級、token、class）照 `think-space-ui`；這份管**怎麼運作**。

原則：**先用瀏覽器原生的元素與 CSS，不自己重做、不加套件。** 原生的東西自帶無障礙、焦點、Esc、top layer，也比 JS 快。

## 瀏覽器支援

- Baseline「廣泛可用」的功能直接用。
- 比較新的（`closedby`、`popover="hint"`、`interestfor`、anchor positioning、`@starting-style` 的退場動畫、`scheduler.yield()`、scroll-state query…）當**漸進增強**：先 feature detect，不支援時要能用（少了動畫或點外面關閉可以，功能不能壞）。不要整包載 polyfill。例子：`ui/InfoTip.tsx`（不支援 `hint` 的瀏覽器打開時換成 `auto`）。
- React 還不認得的屬性用展開寫：`{...{ closedby: "any" }}`、`{...{ interestfor: id }}`、`popover={"hint" as never}`。不要因為型別不認得就拿掉。

## 對話框

- 擋住頁面的（確認、表單、選擇）：`<dialog>` 加 `showModal()`。瀏覽器自己會讓背景 inert、把焦點關在裡面、Esc 與手機的返回關掉、關了把焦點還給打開它的按鈕。所以：
  - **不要**加 `role="dialog"`、`aria-modal`、自己的 focus trap、`inert`、Esc 的 handler、關閉後還焦點的程式。
  - **不要**用 `show()` 或 `open` 屬性打開 modal；不要對 `.modal` 無條件設 `display`（會蓋掉關著的狀態，要寫 `dialog[open]` 或 `:not([open]) { display: none }`）。
- 名稱：`aria-labelledby` 指到標題（沒有標題就 `aria-label`）；說明用 `aria-describedby`。
- 一開始的焦點：表單放在第一個欄位；**刪除、永久刪除這類確認放在「取消」**（`autoFocus`），Enter 才不會誤刪。
- 關閉方式（`closedby`）：一般的選擇、清單、說明用 `closedby="any"`（Esc、點外面都關）；**有打到一半的內容**的表單不要點外面就關，用預設（只有 Esc），並在 `cancel` 事件裡擋下來問（不要只靠 `closedby="none"`，不支援的瀏覽器照樣會關）。「取消」按鈕要走同一個檢查時用 `requestClose()`。
- 對話框裡有自己吃 Esc 的東西（`[[` 選單、@ 選單、搜尋框先清字）：在那個元件裡 `preventDefault()` 加 `stopPropagation()`，Esc 一次只關一層（現在的 `MoveDialog`、`AskPage` 就是這樣）。
- 背景不要跟著捲：**不要**在 `html`、`body` 設 `overflow: hidden` 或 `position: fixed`（會讓捲軸消失、版面跳）。改用：

```css
dialog.xxx:modal { overscroll-behavior: contain; }
dialog.xxx::backdrop { overflow: hidden; overscroll-behavior: contain; }
```

- 不擋住頁面的面板（AI 面板、資訊面板這類）不是 modal：不要用 `showModal()`；一定要有看得到的關閉按鈕，而且不要蓋住正在 focus 的東西。
- 通知（`.toast`）不要從 modal 裡跳，也不要在 modal 開著時跳（背景是 inert，讀屏讀不到、看的人也會錯過）：等對話框關了再說。

## 選單、提示、浮在上面的小框

- 不是對話框的浮層（選單、說明、hovercard、下拉）用 `popover` 屬性，不用 `<dialog>`，也不要自己寫 z-index 與「點外面關閉」。
- 選單一律用 `ui/Menu.tsx`。它的鍵盤規則（自己做類似的東西時也照這個）：用鍵盤打開時焦點到第一項、用滑鼠打開時焦點留在按鈕；↑↓ 換項、Home／End 到頭尾；Esc 關掉並把焦點還給按鈕；Tab 離開選單（不要把焦點關在裡面）；選了就關。沒做方向鍵就**不要**標 `role="menu"`／`menuitem`，用一般的按鈕清單。
- 說明文字：
  - 按鈕本身的簡短說明（Icon 按鈕的名稱）：`title` 就夠。
  - 想看才看的補充說明（為什麼、怎麼算的）：ⓘ 的 toggletip，用 `ui/InfoTip.tsx`（`popover="hint"` 加 `interestfor` 滑過或 focus 打開、`popovertarget` 點了打開）。它要能按 Esc 關、滑鼠移到提示上不會消失。
  - 大部分人做事時一定要知道的（密碼規則、限制）：直接寫在畫面上，不要藏進提示。
- 位置：新的浮層優先用 CSS anchor positioning（`position-area`、`position-try-fallbacks` 讓它碰到邊時換邊），不用 JS 算座標；不支援時要退回固定的位置也看得到、能用。

## 動畫

- 進場用 `@starting-style`（寫在打開狀態的規則裡面）；`<dialog>`、popover 的退場要在 `transition-property` 加 `display, overlay`，並**另外一行**寫 `transition-behavior: allow-discrete`（寫進 `transition` 簡寫裡，舊瀏覽器會整條丟掉）。不支援退場動畫的瀏覽器就是直接消失，可以接受。
- 會移動的（`transform`、位移、縮放）只放在 `@media (prefers-reduced-motion: no-preference)` 裡；`reduce` 時只留很短的淡入淡出或不動。**不要**全站設 `animation-duration: 0.01ms`。顏色、底色的變化不算動畫，不用關。
- 時間與曲線用 `:root` 的 `--motion-*`、`--ease-*`：浮層打開 160ms、收起 110ms，讓位 220ms，換頁 300ms 以內；退場比進場快。只用 `opacity` 與 `transform`。
- 新的對話框、選單、通知：外框加 `ref={leaving}`（自己有 ref 的用 `useLeaving(ref)`，`ui/leaving.ts`），收起時就會淡出；打開的動作由 class（`.modal`、`.menu-list`、`.toast`）帶著。刪除前的確認用 `confirmFirst()`（`ui/confirm.tsx`），不用 `window.confirm`。見 [ADR 0117](../../../docs/adr/0117-overlays.md)。
- 會增減、換順序的清單旁邊放 `<MakeRoom items="selector" of={順序} />`（`ui/MakeRoom.tsx`），會在不同區塊間移動的項目加 `data-id`。見 [ADR 0118](../../../docs/adr/0118-lists-make-room.md)。
- 圖（心智圖、循環圖）重排時節點與線用 `useSettle`（`diagram/settle.ts`），按鈕讓畫面移動時用 `useViewport` 的 `fit`、`zoomBy`、`centre`、`reveal`，動作已經在裡面。見 [ADR 0119](../../../docs/adr/0119-diagrams-move.md)。
- 換頁一律走 wouter 的 `navigate`／`Link`（`shell/site-location.ts` 會加轉場與還原捲動位置），不要自己呼叫 `startViewTransition`；同一頁裡大塊的切換用 `shell/transition.ts` 的 `change()`。返回的連結帶 `state={BACK}`。選中的底色用 `ui/sliding-mark.ts`。見 [ADR 0115](../../../docs/adr/0115-page-transitions.md)。

## 鍵盤與中文輸入法

- **自己處理 Enter 的地方（送出問題、改名、搜尋框、`Enter` 新增節點…）一定先檢查輸入法**：注音、倉頡、日文都用 Enter 選字，不檢查就會把打到一半的字送出去。

```ts
if (e.key === "Enter" && !e.shiftKey) {
  e.preventDefault();
  if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 還在選字（Safari 的事件順序要靠 229）
  submit();
}
```

- `⌘`/`Ctrl`+Enter 不會和輸入法衝突，不用檢查。全站快捷鍵已經在 `shell/shortcuts.ts` 的 `keyOf` 處理，頁面的鍵用 `useShortcuts`。
- 鍵盤是捷徑，不是唯一的入口：一定有看得到的按鈕（送出、完成、關閉）。

## 表單與錯誤

- 能用 HTML 的限制就用（`required`、`type="url"`、`type="email"`、`maxLength`、`pattern`），讓瀏覽器檢查。
- 錯誤**在使用者改過、離開欄位或按送出之後**才顯示：樣式用 `:user-invalid`（不是 `:invalid`，那會一打開就紅）。
- 錯誤一定有字（`<p className="error">`），不能只靠紅框；錯誤的字只在有錯時放進欄位的 `aria-describedby`（一直掛著的話讀屏一進欄位就念錯誤），並同時設 `aria-invalid`。
- 送出失敗時把焦點移到第一個有錯的欄位。
- 伺服器回來的錯誤（409 衝突、413 空間滿）寫在欄位或 `.notice.danger`（`role="alert"`），不要只跳 toast。

## 分頁與一排的按鈕

- 選中的樣子由 `aria-selected`／`aria-pressed`／`aria-current` 畫（不要另外一個 class），畫面和讀屏才不會不一致。
- 選中不能只靠顏色（WCAG 1.4.1）：`.tabs` 的底線、`.segmented` 的白色 lens 都是形狀，照用。選中時**不要改變分頁的大小**（不要加粗、改 padding），不然旁邊的分頁會跳。
- 分頁不換行：放不下時整排可以左右捲（`overflow-x: auto`，分頁 `flex: none`），換分頁時用 `scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" })` 只捲那一排、不捲整頁。
- 換頁面的導覽是連結（`<a aria-current="page">`），不是 tab 元件；`role="tab"` 只給同一頁裡切換內容。

## 收起來的內容

- 收合的段落、「顯示更多」優先用 `<details>`／`<summary>`：瀏覽器的頁內搜尋（Ctrl/⌘+F）找得到、會自己打開。
- 要自己畫開關時用 `hidden="until-found"`，並在 `beforematch` 事件裡同步按鈕的 `aria-expanded`；不要對它設 `display`、`visibility`，也不要在它身上放 padding、框線（收起時還會佔空間）。
- 只是給讀屏看的字用 `.visually-hidden`（或 `aria-label`），不要用 `hidden="until-found"`。

## 捲動與提示

- 側欄已經用 scroll-driven animation 讓上下還有內容的那邊變淡（不用 JS），新的長清單照同一個做法。橫的一排（chip、分頁）用淡出；直的、要讀到最後一行的內容（文字、表格、對話框裡的清單）用陰影。提示是輔助，原本的捲軸或捲動方式不能拿掉。
- 自己的捲動區（面板、清單）加 `overscroll-behavior: contain`，捲到底不要帶著整頁跑。

## 效能（打字、點擊要快）

- 一次做很多事（排版 500 個節點、處理大量資料、解析長文）會卡住點擊與打字：拆開做，中間 `await scheduler.yield()`，不支援時用 `await new Promise((r) => setTimeout(r, 0))`。能丟給 worker 的丟給 worker。
- 長清單（收件匣、卡片牆、垃圾桶、搜尋結果）**在第一個畫面以外的**項目可以加 `content-visibility: auto` 配 `contain-intrinsic-size: auto <估計的高度>`（一定要配，不然捲軸會跳）；第一個畫面裡的不要加。加了之後用 Tab 走一遍，確定都走得到。
- 一塊會常常變的複雜區域（白板旁的面板、清單的一欄）可以用 `contain: layout style` 把重排關在裡面。
- 影片、音檔、iframe 一開始不載入（`preload="none"`、`loading="lazy"`、先畫縮圖，按了才載），網站已經這樣做（`EmbedView`、`PageCardView`、`ArticleAudio`），新的照做。
- 大的程式庫只在用到時 `import()`（見 `web/test/bundle-boundaries.test.ts`）。

## 文字排版與縮放

- 短的標題（對話框、空狀態、卡片標題）可以加 `text-wrap: balance`；文章的段落、引言、清單用 `text-wrap: pretty`（少掉最後一行只有一個字）。**不要**整站套用，很吃效能。
- 放字的框不要寫死高度（`height`、小的 `max-height`），字放大到 200% 時要能長高、換行；句子不要 `white-space: nowrap`（單行的名稱用省略號可以）。
- 不要在 `html`／`:root` 改 root 的 `font-size`。
- CSS 的 `content` 不放有意義的字（狀態、標籤要在 DOM 裡）；純裝飾的符號寫 `content: "→" / ""`，讀屏才不會念。

## 安全

- 使用者或外面來的 HTML 一律經過 DOMPurify 或跳脫才放進 `dangerouslySetInnerHTML`（`web/test/tsx-rules.test.ts` 檢查），不用 `eval`、`new Function`。
- 不信任的內容放進 iframe 時給 `sandbox`（不要同時給 `allow-scripts` 和 `allow-same-origin`）與 `referrerpolicy="no-referrer"`，照互動頁、HTML 文章的做法。

## 想看細節

原始的指引在 `GoogleChrome/modern-web-guidance-src` 的 `guides/<分類>/<名稱>/guide.md`（公開 repo）。和這裡有關的：`ui-components/dialog`、`ui-behaviors/{light-dismiss-a-dialog,prevent-page-scroll-under-modal-dialog,animate-to-from-top-layer,animate-element-entry-exit,motion,search-hidden-content}`、`ui-components/{menu,tooltip,tabs,persistent-toast-notifications}`、`forms/{ime-safe-enter-submit,validate-input-after-interaction}`、`accessibility/{accessible-error-announcement,accessible-generated-content,respect-os-text-scale}`、`ui-atoms/scrollability-affordance-hints`、`performance/{break-up-long-tasks,defer-rendering-heavy-content,interactions-in-complex-layouts}`、`visual-design/improve-text-layout-and-legibility`。這份 skill 和指引不一樣時，照這份（它已經依這個網站調整過）。

## 檢查清單

- [ ] 新的對話框是 `<dialog>` 加 `showModal()`，有 `aria-labelledby`、`closedby` 選對了、刪除的確認焦點在「取消」、`::backdrop` 不讓背景捲。
- [ ] 浮層用 `popover`／`Menu`／`InfoTip`，沒有自己寫 z-index 與點外面關閉。
- [ ] 自己處理 Enter 的地方有檢查 `isComposing`／`keyCode === 229`（用注音打一次字試試）。
- [ ] 表單的錯誤在 `:user-invalid` 之後才出現、有字、有 `aria-describedby`。
- [ ] 會移動的動畫只在 `prefers-reduced-motion: no-preference`；新的功能有 feature detect、不支援時照樣能用。
- [ ] 長清單、一次處理很多東西時不會卡住打字與點擊。
