# P1 畫布驗證 Spike 結果

日期：2026-10-26
計畫：`docs/superpowers/plans/2026-10-26-p1-canvas-spike.md`
程式碼：`spike/excalidraw/`（丟棄式，不會被正式專案沿用）

## 結論

**採用方案 A：卡片用 Excalidraw 的 `embeddable` 元素 + `renderEmbeddable` 自訂 React 元件。** 所有效能指標都遠優於目標，箭頭、框、undo 都能直接沿用 Excalidraw 原生功能。不需要試方案 B。

有幾個 Excalidraw 預設行為需要在 P4 處理（見「P4 必須處理的事項」）。

## 測試環境

- MacBook Pro M3 Pro、18 GB RAM
- Google Chrome 155（由 playwright-core 以 headless 模式驅動），視窗 1440×900
- `vite build` 後的 production bundle，`vite preview` 提供
- `@excalidraw/excalidraw@0.18.1`、React 19.3、TipTap（StarterKit）、marked
- 測試資料：450 張便利貼 + 50 張約 2000 字的中文 markdown 卡片（含標題、清單、粗體、提及）+ 20 個框 + 100 條綁定在卡片上的箭頭 + 50 條手繪線條，共 670 個 Excalidraw 元素

**注意：** headless 模式量到的是主執行緒的影格間隔，不含 GPU 合成到螢幕的成本。請在你自己的 Chrome 上確認一次（方法見文末）。

## 效能數字（每項三次）

| 項目 | 目標 | 500 張卡片 | 1000 張卡片（壓力測試） |
|---|---|---|---|
| 載入到可互動（從導覽開始算） | ≤ 1000 ms | 170–187 ms | 178–193 ms |
| 平移 3 秒（平均 / 最低 fps） | ≥ 50 fps | 60 / 59.5 | 60 / 59.5 |
| 縮放 3 秒（平均 / 最低 fps） | ≥ 50 fps | 60 / 59.5 | 60 / 59.5 |
| 全景縮放後平移（最壞情況） | ≥ 50 fps | 60 / 59.5 | 60 / 59.5 |
| 打字延遲（2000 字卡片內，平均 / 最大） | ≤ 50 ms | 7.3–7.9 / 15–16 ms | 6.2–6.9 / 15–16 ms |

全景縮放時 500 張卡片中有 428 張的 DOM 被掛載（Excalidraw 只掛載曾經進入過視窗的卡片），仍維持 60 fps。

## 行為檢查

| # | 檢查項目 | 結果 | 觀察 |
|---|---|---|---|
| 1 | 箭頭綁在卡片上，拖動卡片時箭頭跟著走 | ✅ 通過 | 箭頭起點重新貼齊卡片邊緣 |
| 2 | 卡片拖進框裡、移動框時卡片與箭頭一起移動 | ✅ 通過 | 拖入後 `frameId` 自動設定；拖動框名稱移動整個框，原有卡片、拖入的卡片、框內箭頭都一起移動 |
| 3 | 滾輪在卡片上的行為 | ⚠️ 依狀態而定 | 卡片**未啟用**時，滾輪操作畫布；卡片**啟用**後（點一下選取、再點一下啟用），滾輪捲動卡片內容、畫布不動 |
| 4 | 編輯中按 Delete/Backspace 只刪字 | ✅ 通過 | 卡片不會被刪除 |
| 5 | 編輯中離開卡片，內容不遺失 | ✅ 通過 | 點擊卡片外即寫回元素 |
| 6 | 全景縮放時操作流暢 | ✅ 通過 | 見效能表 |
| 7 | Undo 對卡片移動有效 | ✅ 通過 | ⌘Z 回到原位 |
| — | 提及連結點擊跳轉 | ✅ 通過 | `scrollToContent` 移動並放大到目標卡片 |
| — | 自訂連結 `thinkspace://card/<id>` | ✅ 通過 | `validateEmbeddable` 可接受，Excalidraw 不會清掉 |

## P4 必須處理的事項

1. **卡片元件必須 memo，並自己訂閱狀態。** Excalidraw 每次重繪（包括每一格平移）都會對所有已掛載的卡片呼叫 `renderEmbeddable`，而且卡片一旦出現過就不會卸載。spike 的作法是：`renderEmbeddable` 的 callback 保持不變，卡片用 `React.memo`，並用一個小型 external store（`useSyncExternalStore`）訂閱「目前編輯中的卡片」。不這樣做，效能會隨卡片數量下降。
2. **雙擊直接進入編輯。** Excalidraw 預設要「點一下選取 → 再點一下啟用 → 雙擊」才能編輯卡片，而且在已有其他卡片啟用時這個流程不穩定（自動測試中曾失敗）。spike 在外層用 capture 階段攔截雙擊：算出場景座標、找到卡片、設定 `activeEmbeddable` 並開啟編輯器。無論原本是什麼狀態都能直接進入編輯，已驗證可行。
3. **隱藏 Excalidraw 的連結彈窗。** 選取卡片時，Excalidraw 會顯示它的超連結編輯彈窗（因為卡片是帶連結的 embeddable），會擋住旁邊的東西，使用者也不該看到 `thinkspace://` 連結。P4 需要對卡片隱藏這個彈窗。
4. **滾輪行為（我的建議）：** 維持 Excalidraw 預設，也就是未啟用的卡片上滾輪操作畫布，啟用或編輯中的卡片才捲動內容。理由：大部分時間你在畫布上移動，若長文字卡會「吃掉」滾輪，在一堆卡片間移動會很卡手（Miro 也是這樣）。若你希望滑鼠停在卡片上就能直接捲動內容，請告訴我。
5. **不要依賴 Excalidraw 的 skeleton 轉換器建立框與箭頭。** 用 `children` 建框時，轉換器算出的框範圍會互相包含（每個框都包住前面所有列），帶綁定的箭頭也會被放在原點。正式專案從資料庫重建畫布時，應直接存讀完整的 Excalidraw 元素 JSON，不經過 skeleton 轉換。
6. **Bundle 體積：** Excalidraw 的主 chunk 約 1.8 MB（gzip 後 744 KB）。在本機量到的載入時間沒問題，但第一次經由網路開啟會比較慢。P8 部署時要設定長效快取，必要時拆 chunk。

## 正式專案的資料模型（建議）

- **卡片（便利貼、文字卡）**：Excalidraw `embeddable` 元素
  - `id` = 元素 id
  - `link = "thinkspace://card/<id>"`
  - `customData = { kind: "sticky", text } | { kind: "markdown", markdown }`
- **框**：原生 `frame` 元素，`name` 為框名稱；卡片以 `frameId` 指向所屬的框。
- **箭頭**：原生 `arrow` 元素；關聯從 `startBinding.elementId` / `endBinding.elementId` 取得。
- **手繪線條、方塊等**：原生元素，不做處理。
- **後端 `ElementRecord.data`**：存完整的 Excalidraw 元素 JSON。`ElementRecord.text` 存可搜尋文字：便利貼文字、markdown、框名稱、圖片標題。這與 P2 計畫的設計一致。
- **編輯器存檔**：spike 為了省事把 TipTap 的 HTML 直接寫回 `customData.html`。正式專案要轉回 markdown 存進 `customData.markdown`（例如使用 TipTap 的 markdown 擴充），並在 P4 驗證轉換來回不會遺失格式。

## 這次沒有驗證到的

- 在真實（非 headless）Chrome 視窗中的 GPU 合成效能。
- 圖片元素（P7）。
- 手機瀏覽器的觀看體驗（P8）。
- markdown ↔ 所見即所得 的來回轉換是否無損（P4）。

## 你自己確認的方法

預覽伺服器目前在跑。用你的 Chrome 打開 http://localhost:4173 ，按右下角的「平移測試」「縮放測試」「全景縮放測試」，看畫面上的 fps 數字。再自己試試拖卡片、拉箭頭、雙擊卡片編輯、把卡片拖進框裡、拖動框的名稱。
