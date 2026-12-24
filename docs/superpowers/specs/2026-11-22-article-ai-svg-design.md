# 文章 AI 畫 SVG 插圖（2026-11-22）

Paul 的要求：「我有辦法用文章 AI 去生一張 svg 插入嗎」。之前文章 AI 的「圖片」只有 OpenAI、Gemini 的生圖模型；文字模型寫的 SVG 原碼放進文章會被 sanitize 拿掉。

## 做法

- 文章 AI 面板「圖片」分頁上方多一組「生圖／SVG 插圖」切換（`reader/ai/ArticleAiImage.tsx`）。SVG 插圖用「文章 AI 的模型」（設定頁的那組，Claude、GPT、Gemini 都行）畫，所以只要有那家的 key；生圖照舊要 OpenAI 或 Gemini 的 key。
- 同一個 API：`POST /api/articles/<id>/ai/image` 的 body 多 `kind: "picture" | "svg"`（沒有是 `picture`）。回應、心跳、錯誤、同時 2 張、空間上限、3 分鐘上限、瀏覽器斷線就停都和生圖一樣（`application/article-image-service.ts`）。帶的 key 是 `keysForChoice(文章 AI 的選擇)`。
- 伺服器：用 `ArticleWriter`（文章 AI 的模型）照 `SVG_SYSTEM` 問，收完整個回答 → `domain/article-svg.ts` 的 `svgOf` 取出第一個 `<svg`…最後一個 `</svg>` → 白板 AI 的 `cleanSvg` 白名單**重建**（沒有 script、事件屬性、`<image>`、`foreignObject`、外部連結、外部 `url(`）→ `sizedSvg` 依形狀（橫 1200×800、方 1000×1000、直 800×1200）設好 `width`／`height`（沒有 `viewBox` 補一個）→ `processImage`（sharp 畫成 WebP，Docker 裡有 Noto CJK）存成一般的 `files`。**文章裡只有 `/api/files/<id>/display` 的圖，沒有 SVG 原碼**，訪客、匯出、備份照舊。
- 模型沒給 SVG、清完不是 SVG、sharp 讀不出來：502 `ai_failed`，`detail` 說明，什麼都不存。模型的錯誤照文章 AI（`invalid_key`、`rate_limited`、`refused`；`cut_off` 當 `ai_failed`）。
- 試用版沒有文章 AI，所以也沒有這個。

## e2e（`article-ai`、`accounts`、`privacy`）

1. 只有 Claude 的 key：選「SVG 插圖」、描述、生成 → 預覽 → 插入到游標 → 完成 → 重新載入還在。
2. 假模型回帶 `<script>`、`onload`、外部 `href` 的 SVG：存下的是 WebP、內容沒有那些，頁面沒有連外。
3. 模型回的不是 SVG：錯誤訊息，什麼都沒插入。
4. 空間已滿：不問模型，「空間已滿」（`accounts`）。
5. 訪客打 `kind: "svg"` 同一個 401；沒插入的圖訪客 404（`privacy`）。

## 之後的修改（2026-11-22）

- 「文字」分頁的回答裡有 SVG 時可以「插入成圖片」（瀏覽器畫成 PNG，存成一般的圖片）。
- 拿掉「橫／方／直」（Paul：讓 AI 自己決定，不滿意再從描述指定）：請求不帶 `shape`；OpenAI `size: "auto"`、Gemini 不送 `aspectRatio`、SVG 由模型選畫布，`sizedSvg` 照它的比例把長邊放到 1200。
- 「生圖」與「SVG 插圖」都可以附圖（最多 5 張，縮到長邊 1568px，不存）：OpenAI 改打 `/v1/images/edits`，Gemini 是 `inlineData`，SVG 是文章 AI 模型的圖片輸入。
