# P1 畫布驗證 Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 量測 Excalidraw 加上自訂卡片（便利貼、markdown 文字卡）在 500 個元素下是否達到效能目標，並確認箭頭與框能綁定卡片，產出一份報告供使用者決策。

**Architecture:** 丟棄式 Vite + React 小程式，放在 `spike/excalidraw/`。卡片以 Excalidraw 的 `embeddable` 元素實作（方案 A），由 `renderEmbeddable` 渲染自訂 React 元件；非編輯中的卡片只渲染靜態 HTML，同一時間只有一張卡片掛載編輯器。若方案 A 不達標，才試方案 B（矩形元素 + 與畫布座標同步的 HTML 疊層）。

**Tech Stack:** Vite、React（Vite react-ts 範本的預設版本）、TypeScript、`@excalidraw/excalidraw@0.18.1`、`marked`（markdown → HTML）、`@tiptap/react` + `@tiptap/starter-kit`（所見即所得編輯）。

**Spec:** `docs/superpowers/specs/2026-10-26-think-space-design.md`

## Global Constraints

- 這是 spike：不寫測試、不追求程式品質，程式碼**不會**被正式專案沿用（沿用需重新提出）。
- 不得使用任何會顯示浮水印或需要付費授權的套件。
- 效能目標（spec 第 4 節）：500 元素的 space 1 秒內可互動；平移、縮放、拖動目標 60fps；文字卡打字無可感知延遲。
- 本 spike 的驗收標準：平均 fps ≥ 50（在使用者的 Mac + Chrome 上）、載入到可互動 ≤ 1000ms、按鍵到畫面更新 ≤ 50ms。
- 卡片的 Excalidraw element `id` 就是卡片 id（之後的資料模型以此為準）。

## Review Focus

- 在卡片上滾動滑鼠滾輪：應捲動卡片內容，不應縮放或平移畫布；在卡片外滾動則照常操作畫布。
- 縮小到看得到整個 space 時（所有卡片都在視窗內），fps 仍需量測並記錄，這是最壞情況。
- 正在編輯文字卡時按 Delete/Backspace：應刪字，不應刪除整張卡片。
- 編輯中的卡片被拖出視窗外再拖回來：編輯內容不應遺失。
- 框被移動時，框內的卡片和綁在卡片上的箭頭都要跟著移動。

以上五點都在 Task 4 的手動檢查清單中逐一記錄。

---

### Task 1: 建立 spike 專案與測試資料

**Files:**
- Create: `spike/excalidraw/`（由 Vite 產生）
- Create: `spike/excalidraw/src/fixture.ts`
- Modify: `spike/excalidraw/src/App.tsx`

**Interfaces:**
- Produces: `makeFixture(opts: { stickies: number; markdownCards: number; frames: number; arrows: number; freehand: number }): ExcalidrawElementSkeleton[]`

- [ ] **Step 1: 建立專案並安裝套件**

```bash
cd <repo 根目錄>
npm create vite@latest spike/excalidraw -- --template react-ts
cd spike/excalidraw
npm install
npm install @excalidraw/excalidraw@0.18.1 marked @tiptap/react @tiptap/starter-kit @tiptap/pm
```

Expected: `npm run dev` 可啟動並顯示 Vite 預設頁面。

- [ ] **Step 2: 實作 `makeFixture`**

依 `opts` 產生元素，用 `convertToExcalidrawElements` 轉成正式元素：
- 便利貼：`type: "embeddable"`，`link: "thinkspace://card/<id>"`，`customData: { kind: "sticky", text }`，尺寸 200×200，`text` 為 20–80 字中文。
- 文字卡：同上但 `customData: { kind: "markdown", markdown }`，尺寸 400×500，`markdown` 為約 2000 字中文，含 `#`/`##` 標題、清單、粗體，並在內文放一個 `[[<另一張卡片 id>|顯示文字]]`。
- 框：`type: "frame"`，有 `name`，每個框包住約 10 張卡片（卡片設 `frameId`）。
- 箭頭：`type: "arrow"`，`start`/`end` 綁定到兩張隨機卡片的 id。
- 自由線條：`type: "freedraw"`，各 50 個點。
- 元素以格狀排列在約 20000×20000 的區域，避免重疊。

- [ ] **Step 3: 在 `App.tsx` 全螢幕渲染 Excalidraw，載入 `makeFixture({ stickies: 450, markdownCards: 50, frames: 20, arrows: 100, freehand: 50 })`**

記得 `import "@excalidraw/excalidraw/index.css"`。`validateEmbeddable` 對 `thinkspace://card/` 開頭的連結回傳 `true`。此時 `renderEmbeddable` 先回傳一個只顯示 `customData.kind` 的 `<div>`。若 Excalidraw 會把自訂 scheme 的連結清掉（卡片顯示成空白或被改成 `about:blank`），改用 `https://card.thinkspace.invalid/<id>`，並在報告中記錄。

- [ ] **Step 4: 執行並確認**

Run: `npm run dev`，用 Chrome 打開。
Expected: 畫布上看得到 500 張卡片佔位、框、箭頭、線條，沒有 console error。

### Task 2: 卡片渲染與編輯（方案 A）

**Files:**
- Create: `spike/excalidraw/src/CardView.tsx`
- Create: `spike/excalidraw/src/CardEditor.tsx`
- Modify: `spike/excalidraw/src/App.tsx`

**Interfaces:**
- Consumes: Task 1 的 `customData` 形狀 `{ kind: "sticky", text } | { kind: "markdown", markdown }`
- Produces: `CardView({ element, editing, onStartEdit, onChange })`

- [ ] **Step 1: `CardView` 靜態渲染**

便利貼顯示純文字（黃底）；文字卡用 `marked` 轉 HTML 顯示，`overflow: auto` 讓內容在卡片內捲動。`[[id|label]]` 渲染成 `<a>`，點擊時用 `excalidrawAPI.scrollToContent(targetElement, { fitToContent: true, animate: true })` 跳過去。

- [ ] **Step 2: 單一編輯器**

App 維護 `editingId: string | null`。雙擊卡片 → `editingId = 該卡片 id`，只有這張卡片渲染 `CardEditor`（TipTap，初始內容由 markdown 轉成 HTML）。點擊卡片外 → 結束編輯，把內容寫回該元素的 `customData`（用 `updateScene`）。

- [ ] **Step 3: 滾輪與鍵盤事件隔離**

卡片內的 `wheel` 事件在內容可捲動時 `stopPropagation`；編輯中的鍵盤事件 `stopPropagation`，避免觸發 Excalidraw 快捷鍵（Delete 刪元素、字母切工具等）。

- [ ] **Step 4: 執行並確認**

Run: `npm run dev`
Expected: 文字卡顯示排版後的 markdown、可在卡內捲動；雙擊可編輯、打字正常；點提及連結會跳到目標卡片。

### Task 3: 量測工具

**Files:**
- Create: `spike/excalidraw/src/perf.ts`
- Modify: `spike/excalidraw/src/App.tsx`

**Interfaces:**
- Produces: `measureLoad(): number`（ms）、`runPanBenchmark(api, durationMs: number): Promise<{ avgFps: number; minFps: number }>`、`runZoomBenchmark(api, durationMs: number): Promise<{ avgFps: number; minFps: number }>`

- [ ] **Step 1: 載入時間**

`main.tsx` 開頭記錄 `performance.now()`；Excalidraw 的 `excalidrawAPI` callback 之後下一個 `requestAnimationFrame` 再記一次，差值即載入到可互動時間。

- [ ] **Step 2: 平移/縮放 benchmark**

用 `requestAnimationFrame` 迴圈在 3000ms 內每格以 `api.updateScene({ appState: { scrollX, scrollY } })` 平移（縮放版本改 `zoom`），記錄每格間隔算出平均與最低 fps。畫面角落放三個按鈕：「平移測試」「縮放測試」「全景縮放測試」（先 `scrollToContent` 看到全部元素再做平移）。結果顯示在畫面上並 `console.table`。

- [ ] **Step 3: 打字延遲**

在 `CardEditor` 的 `keydown` 記時間戳，在下一個 `requestAnimationFrame` 計算差值，保留最近 50 次的平均與最大值，顯示在畫面角落。

- [ ] **Step 4: 執行並確認**

Run: `npm run dev`，點三個測試按鈕。
Expected: 畫面上出現三組 fps 數字與載入時間。

### Task 4: 量測、手動檢查與報告

**Files:**
- Create: `docs/superpowers/spikes/2026-10-26-excalidraw-spike-results.md`

- [ ] **Step 1: 用 production build 量測**

```bash
cd spike/excalidraw && npm run build && npx vite preview
```

在 Chrome（關閉 devtools）各跑三次：載入時間、平移、縮放、全景縮放、打字延遲（在 2000 字的文字卡中連續打 50 字）。

- [ ] **Step 2: 手動檢查清單（每項記錄「通過/失敗 + 觀察」）**

1. 手動拉一條箭頭連到兩張卡片，拖動卡片時箭頭跟著走。
2. 把卡片拖進框裡，移動框時卡片與箭頭一起移動。
3. 在卡片上滾輪 → 捲動卡片內容；卡片外滾輪 → 操作畫布。
4. 編輯中按 Delete/Backspace → 只刪字，卡片不會被刪。
5. 編輯中把畫布拖到卡片離開視窗再拖回 → 內容還在。
6. 全景縮放（看到全部 500 元素）時操作是否可接受。
7. Undo/redo 對卡片移動是否有效。

- [ ] **Step 3: 若方案 A 任一驗收標準不達標，試方案 B**

方案 B：卡片改為 `rectangle` 元素（`customData` 相同），另疊一層 `position: absolute` 的 HTML 層，依 `onScrollChange` 與 `appState.zoom` 計算每張卡片的螢幕座標，只渲染視窗內的卡片。重跑 Step 1–2。

- [ ] **Step 4: 撰寫報告**

`docs/superpowers/spikes/2026-10-26-excalidraw-spike-results.md` 包含：測試環境（機型、Chrome 版本）、每項數字（三次平均）、手動檢查結果、遇到的問題、**建議採用的卡片實作方式**，以及正式專案的資料模型需要的元素欄位（例如 `customData` 結構）。

- [ ] **Step 5: 回報使用者**

把報告重點與建議告訴使用者；若有任一項不達標，說明原因與可能的方向，由使用者決定下一步。
