# 白板 AI（AI 輔助產生卡片）：設計（2026-11-06，Paul 已確認）

## 目標

在白板上用文字與圖片跟 AI 對話，AI 在這個白板上產生便利貼、框卡、純文字、Excalidraw 原生圖形、箭頭、框、嵌入、圖片（使用者附的圖，或 AI 畫的 SVG）。只有擁有者能用。

## Paul 已決定（2026-11-06）

1. 「AI 產生圖片」：讓 Claude 畫 SVG，放上白板時變成圖片元素。
2. 白板 AI 有自己的模型設定（不和翻譯共用）。
3. 對話不存到伺服器。
4. 之後要支援其他模型（GPT、Gemini 等）：這次不做，但介面要能直接加上去（見「模型與擴充性」）。

## 畫面

- **桌機**：底部「卡片」工具列在「畫線」後面加「✨ AI」（`CanvasCardBar`）。點了在右側開「AI」面板（和 `InfoPanel` 同一個位置，兩者只開一個），畫布照常可以平移、選取。
- **手機**：右下 ＋ 選單（`CanvasAddMenu`）加「AI」，打開底部抽屜（約半個畫面高）。
- 面板內容：對話紀錄（AI 的文字回覆、每批產生的元素一行「已加上 6 個元素 · 復原這批」）、輸入框（Enter 送出、Shift+Enter 換行）、📎 加圖片（也可以貼上、拖進面板）、送出／停止、清除對話。
- 選取當作上下文：送出時畫布上選取的元素一起送，輸入框上方顯示「已附上 3 個選取的元素 ×」，按 × 就不送。
- 面板程式 lazy 載入（`canvas/ai/`），沒打開時不下載，不影響畫布的效能指標。
- 訪客的畫布沒有入口。
- 沒設定白板 AI 用的 key：面板顯示「先到設定頁設定」的連結，送出鈕停用。

## AI 能產生的東西（v1）

AI 不直接寫 Excalidraw 的 JSON，而是填一份我們自己定義、和模型無關的「白板計畫」（`shared/src/canvas-plan.ts` 的 `CanvasPlan`），伺服器檢查後用 `shared/src/elements.ts` 的 builder 轉成元素：

| `type` | 轉成 | 欄位 |
|---|---|---|
| `sticky` | 便利貼 | `text`、`color`（固定幾種底色）、`fontSize`、`textAlign`、`verticalAlign` |
| `card` | 矩形／圓形框卡、純文字（`shape`: `rectangle`／`ellipse`／`text`） | 同上，`fill` |
| `shape` | 原生 `rectangle`、`diamond`、`ellipse`、`line` | `stroke`、`fill`、`label`（圖形裡的原生文字） |
| `text` | 原生文字 | `text`、`fontSize`（照現有規則不進搜尋） |
| `arrow` | 箭頭 | `from`、`to`（這次的 `ref` 或白板上既有元素的 id）、`label` |
| `frame` | 框 | `name`、`children`（`ref` 清單） |
| `embed` | 嵌入 | `url`（`parseEmbedUrl` 要認得）、`title` |
| `image` | 使用者附的圖 | `attachment`（這次訊息的第幾張圖）、`title` |
| `svg` | AI 畫的圖 | `svg`、`title` |

每一項有 `ref`（這次計畫內的代號，給箭頭與框用）與 `x`、`y`、`width`、`height`（計畫自己的座標，原點在左上）。

- v1 **只新增，不改、不刪**既有元素。唯一例外：箭頭連到既有元素時，那個元素的 `boundElements` 加上這支箭頭（Excalidraw 綁定需要），由畫布用目前畫面上的元素做（`buildArrow`）。
- 伺服器擋掉：不認得的 `type`、超過 100 項、文字超過 5,000 字、不是 http(s) 或 `parseEmbedUrl` 不認得的嵌入、指到不存在 `ref`／id 的箭頭、不存在的 `attachment`、檢查不過的 SVG。擋掉的項目不放，其餘照放，面板上寫「有 2 項無法放上白板」。
- 文字裡的 `[[`、`{{` 照原樣（AI 可以寫提及與變色），伺服器檢查提及的 id 存在、看得到，不然把它跳脫成純文字。

## 圖片

- **使用者附的圖**：瀏覽器先縮到長邊 ≤ 1568px、轉成 JPEG（有透明的轉 PNG），一則訊息最多 5 張；base64 放在請求裡送到伺服器，再送給模型。伺服器不存。AI 用 `image` 把它放上白板時，畫布才走既有的 `POST /api/files` 上傳、建圖片元素（進 R2 備份與 Notion）；沒放的圖不存。
- **AI 畫的 SVG**：
  - 伺服器先檢查（`domain/canvas-plan.ts` 的 `cleanSvg`）：最多 200 KB；只留白名單的元素與屬性（圖形、路徑、文字、群組、漸層、`defs`/`use` 只准指向文件內的 `#id`）；拿掉 `script`、`foreignObject`、事件屬性、外部的 `href`、`style` 裡的 `url(` 外部網址。
  - 瀏覽器把它畫成 PNG（`<img src="data:image/svg+xml…">` → canvas，2 倍解析度；`<img>` 裡的 SVG 不跑 script、不抓外部資源，用的是使用者電腦的字型，所以中文不會變豆腐），走 `POST /api/files` 上傳，伺服器照舊轉成 WebP。存的是點陣圖，之後不能逐筆編輯；SVG 原始碼不存。

## 模型與擴充性

- 這次只接 Claude（`@anthropic-ai/sdk`），模型 Haiku／Sonnet／Opus 5.5，預設 Sonnet 5.5，effort 預設 medium。
- **和模型供應商無關的介面**（`application/canvas-assistant.ts`）：

  ```ts
  /** 一個供應商（Claude、之後的 OpenAI、Gemini）；use case 只認得這個 */
  interface CanvasAssistant {
    provider: AssistantProvider;            // "anthropic"（之後加 "openai"、"google"）
    check(cfg: AssistantConfig): Promise<void>;   // key 能不能用這個模型
    run(req: AssistantRequest, cfg: AssistantConfig, signal: AbortSignal,
        onText: (delta: string) => void): Promise<AssistantAnswer>;
  }
  interface AssistantRequest {
    system: string;                          // 規則、白板摘要、選取
    turns: { role: "user" | "assistant"; text: string; images: { mediaType: string; base64: string }[] }[];
    plan: JsonSchema;                        // CanvasPlan 的 JSON Schema，各家用自己的 tool／function calling 填
  }
  interface AssistantAnswer { text: string; plan: unknown /* 交給 domain 檢查 */ }
  ```

  各家都支援「圖片輸入」與「用 JSON Schema 定義的 tool」，所以要加一家：
  1. 寫一個 `infrastructure/ai/<家>-canvas-assistant.ts`（`CanvasAssistant`；`check` 給存 key 時試 key 用）。
  2. 在 `shared/src/assistant.ts` 的 `ASSISTANT_PROVIDERS` 加它的模型與 effort 清單（effort 依供應商檢查，`isAssistantEffort`）。
  3. 它的 key：存在 `meta`（例如 `openai.apiKey`），設定頁「AI」區塊加一列 key 的欄位與 API（照 Claude key 的做法，存之前用 `check` 試），在 `services.ts` 的 `ProviderKeys`（`application/assistant-settings.ts`）與 `assistants` 註冊。
  檢查計畫、排版、建元素、隱私、面板都不用動。
- **設定**：`meta` 的 `assistant.provider`、`assistant.model`、`assistant.effort`（不同步 Notion）。key 依供應商存：Claude 用既有的 `ai.apiKey`（設定頁的「Claude API key」只有一把，翻譯與白板 AI 共用 key、各自選模型）；之後的 `openai.apiKey`、`google.apiKey` 放在同一個地方，經 `application/assistant-settings.ts` 的 `ProviderKeys` 讀。
- 設定頁：原本的「AI 翻譯」區塊改成「AI」：Claude API key、翻譯的模型與 effort、**白板 AI 的模型與 effort**。之後加供應商時，白板 AI 的模型選單依供應商分組、各家 key 在同一區。
- `GET /api/settings/assistant`、`PUT /api/settings/assistant`（`{ provider, model, effort }`；只有擁有者，訪客同一個 401），不回傳 key。

## 流程

1. 畫布 `POST /api/spaces/<id>/ai`：`{ turns, images, selection: [元素 id], viewport: { x, y, width, height } }`，請求最多 12 MB。回應是 NDJSON（一行一個 JSON，`AssistantEvent`）：`text`（AI 的文字，邊收邊顯示）、`done`（`{ reply, plan: 檢查過的計畫, dropped }`）、`error`（`{ error }`）。關掉連線就停止模型。
2. `AssistantService.run`（`application/assistant-service.ts`）：
   - 讀這個白板存好的元素做摘要（id、種類、文字前 200 字、位置與大小；最多 300 個，可視範圍內與選取的優先），選取的元素帶全文。
   - 組 system prompt（規則、可以用的 `type`、白板摘要、選取），交給設定的 `CanvasAssistant`。
   - 模型回的計畫交給 `domain/canvas-plan.ts` 的 `checkPlan` 檢查，回檢查過的計畫。格式整個壞掉時重問一次。
   - 3 分鐘逾時（Claude 一次最多 16,000 tokens）；前端按「停止」或關掉面板就中斷（`AbortSignal`）。回答被 max_tokens 截斷（`too_big`）不重問；重問時先送 `retry`，畫面清掉第一次的字。對話送最近 20 輪，第一輪一定是使用者的，每輪最多 10,000 字（前端留最新的部分）。
3. 畫布收到計畫（`canvas/ai/place-plan.ts`）：
   - `layoutPlan` 找可視範圍裡（不夠就旁邊）不和既有元素重疊的空位，把整批搬過去（`shared/src/canvas-plan.ts`，純函式，單元測試）。
   - `image`／`svg` 先上傳（SVG 先畫成 PNG），拿到 file id 再建圖片元素；上傳失敗的那一項不放、面板寫出來。
   - 用 builder 建元素，一次 `updateScene` 加進去（一筆復原紀錄），整批選取並捲到看得到。
   - 存檔走一般的流程（`save-queue.ts`：`base` 版本檢查、outbox、Notion 同步），**伺服器的 AI API 不寫 SQLite**，所以沒有新的寫入路徑，也不可能蓋掉別的東西。
4. 復原：Ctrl+Z 一次拿掉整批（輸入框是空的時候，在面板裡按 Ctrl/⌘+Z 也轉給畫布）；面板上的「復原這批」刪掉這批還在的元素（同樣走一般存檔）。手機上，新的一批放在工具列與抽屜之間看得到的地方。
5. 對話：存在 `sessionStorage`（`think.ai.<space id>`，只有文字與每批的元素 id；圖片不存），重新整理同一個分頁還在，換白板是另一份，關分頁就沒了。送給模型時帶最近 20 輪的文字；圖片只在送出的那一輪帶。
6. 錯誤（面板顯示、白板不變、可以再試）：沒設 key（409 `no_api_key`）、key 無效（`invalid_key`）、429（`rate_limited`）、逾時、格式壞掉（`bad_answer`）、請求太大（413）。

## 隱私

- `POST /api/spaces/<id>/ai`、`/api/settings/assistant` 只有擁有者，訪客同一個 401（不管白板公開、隱藏或不存在）。
- 白板內容與附的圖會送到模型供應商（和翻譯一樣），設定頁寫明。
- 給 AI 的白板摘要只來自這個白板；提及看得到的範圍照擁有者。

## 測試

- 單元：`checkPlan`（每種 type、擋掉的情況）、`cleanSvg`、`layoutPlan`、`AssistantService`（假的 `CanvasAssistant`）、Claude 實作對 fake Messages API。
- `web/e2e/fake-claude.ts` 依 system prompt 認出白板 AI 的請求，照請求文字裡的關鍵字回固定的 `tool_use`，並記錄收到的請求。**永遠不打到 Anthropic**。
- e2e `npm run e2e -w web -- ai-canvas`：
  1. 文字產生便利貼：按 ✨ AI、輸入「列出三個重點」→ 3 張便利貼、整批被選取；重新整理後還在。
  2. 各種元素：便利貼、矩形框卡、圓形框卡、純文字、原生矩形／菱形／文字、框、嵌入 YouTube 都畫對（框卡有外框、嵌入顯示縮圖、元素在框裡）。
  3. 箭頭連到既有卡片：兩端綁定，拖動既有卡片時箭頭跟著動。
  4. 附圖片：貼上一張圖送出 → fake 收到 image block；AI 放上那張圖 → 白板出現圖片，重新整理後載得到。
  5. 沒放的圖不存：附圖但 AI 沒放 → 伺服器沒有新的檔案。
  6. SVG：AI 回一張 SVG → 白板出現圖片元素；含 `<script>`、外部 `href` 的 SVG 被清掉後照常顯示，script 沒跑。
  7. 選取當上下文：選兩張便利貼再問 → 請求帶那兩張的文字；按 × 之後不帶。
  8. 一次復原：產生 5 個元素 → Ctrl+Z 一次全部消失；「復原這批」效果相同，伺服器上也刪了。
  9. 放在空白處：可視範圍中間被佔滿時，新元素不和既有元素重疊。
  10. 多輪對話：第二次發問帶第一輪；重新整理同一個分頁對話還在；換白板是另一份。
  11. 沒設 key：面板顯示設定頁連結、送出鈕停用、沒打 API。
  12. 錯誤：429、key 無效、格式壞掉 → 顯示錯誤、白板沒有新元素、可以再試。
  13. 停止：回應中按「停止」→ 不產生元素。
  14. 不合法的輸出被擋：`javascript:` 嵌入、超過 100 項、指到不存在的箭頭 → 濾掉，其餘照放。
  15. 手機：＋ 選單有「AI」，底部抽屜可以輸入、送出，元素出現在畫面中。
  16. 設定頁：白板 AI 的模型與 effort 可以改、重新整理後還在。
  - `privacy` 情境：訪客畫布沒有 AI 入口；訪客打 `POST /api/spaces/<公開／隱藏／不存在 id>/ai`、`/api/settings/assistant` 都是同一個 401。
  - `perf` 情境：打開 500 元素的白板不下載 AI 面板的程式。
