# 實作計畫：CLI 與 connector 的白板原生元件與圖片

設計：[2026-11-19-native-elements-images-cli-mcp-design.md](../specs/2026-11-19-native-elements-images-cli-mcp-design.md)。每一步先寫會失敗的測試。

1. **shared `native-elements.ts`**：`buildShape`（容器加置中的 label，字放不下時容器長高）、`buildText`、`buildLine`（`line` 或沒綁的 `arrow`）、`buildDraw`（freedraw）、`labelFor`（箭頭與圖形的 label）、`placeLabel`（容器移動、改大小、箭頭重畫後 label 回到中間）、顏色名稱（`strokeHex`、`fillHex`、`colorName`）。字寬用 `export-canvas.ts` 的估算。
2. **`SpaceDraft`**：`addShape`、`addText`、`addLine`、`addDraw`、`addImage` 照舊；`addArrow(from, to, { label, stroke })`；`update` 收 `label`（圖形、箭頭）與獨立文字的 `text`；移動、改大小時 label 跟著；刪圖形時 label 一起刪；箭頭可以接文字與圖片。
3. **`describeElement`**：圖形的 `label`、線的 `points`（白板座標）、`stroke`、`fill`；label 本身列成 `kind: "label"`？——不列：label 併進它的容器（`read_space` 不另外列 bound text）。
4. **connector**：`add_to_space` 多 `shape`、`text`、`line`、`draw`、`image`，`arrow` 多 `label`、`stroke`；`update_card` 多 `label`；新的 `upload_image`（`url`／`svg`／`data`，空間上限、只讀拒絕）。
5. **CLI**：`apply` 的新 `add` 種類、`update` 的 `label`；`think file upload`；`article create|update` 自動上傳本機圖片。
6. **e2e**：`connector` 1–5、`cli` 6–7、`privacy` 8。
7. **文件**：`docs/cli.md`、`docs/connector.md`、`skills/think-space/SKILL.md`、`CLAUDE.md`。
8. 全部單元測試、typecheck、完整 e2e；獨立 review；開 PR。
