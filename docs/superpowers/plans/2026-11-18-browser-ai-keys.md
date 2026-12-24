# 實作計畫：AI key 只存在瀏覽器

設計：[../specs/2026-11-18-browser-ai-keys-design.md](../specs/2026-11-18-browser-ai-keys-design.md)。每個 task 先寫會失敗的測試、看它失敗、再實作；一個 task 一個 commit（英文、加前綴）。

1. **shared**：`KeyOwner`、`RequestKeys`、`AI_KEY_HEADERS`、header 讀寫小工具；拿掉 `AiChoiceView.configured`、`SpeechSettingsView` 的 `configured`／`keyHint`／`openaiConfigured`、`AiKeyView`（或只留 hint 函式給瀏覽器）。單元測試。
2. **伺服器 domain／application**：`forRunning(keys)`、`forTranscribing(keys)`；`AiKeysService` 換成只有 `check(provider, key)`；`SpeechSettingsService` 只存 model 加 `check(key)`；`TranslationService`、`AiJobService`（在 `jobs.add` 之前）／`AssistantService.ask` 收 config、`TranscriptionService`（整理的供應商、模型、key 一起）在開始時拿 key、放在工作記憶體、結束丟掉（含逐字稿等額度與 24 小時保留的段落：段落留、key 不留）。錯誤訊息遮掉請求帶來的每一把 key；停用帳號時翻譯與白板 AI 一起停。單元測試（沒有 key 409、key 只用請求帶來的、工作結束後不再持有、錯誤不帶 key）。拿掉 `createSqliteAiKeysStore`、`speech-settings-store.ts` 的 key，更新現有伺服器測試（`http-speech-settings`、`http-translation`、`http-assistant`、`speech-routing` 等）。
3. **伺服器 http**：`requestKeys(c)`（長度上限、trim）、新的 check 路由、拿掉舊路由、三個開始工作的路由帶 key；確保 `X-Think-Key-*` 不進 log。路由測試（含訪客 401、key 不出現在回應與 log）。
4. **刪舊 key**：每次開資料庫都在 `secure_delete` 下刪 `meta` 的四個 key（回滾後再升級也刪）；啟動時對停用帳號的資料庫檔也刪。單元測試（打開後沒有那四列；再寫回去、再開一次也沒有）。
5. **瀏覽器 vault**：`web/src/settings/ai-key-vault.ts`（IndexedDB＋不能匯出的 AES-GCM、`navigator.storage.persist()`）、按登出先清再打 API。單元測試（用 fake-indexeddb 或 node 的 webcrypto；存的值不是明文）。
6. **瀏覽器畫面**：`AiSettings.tsx` 與 Podcast 設定改用 vault 與 check；`client.ts` 只在 translate、ai、transcribe、check 帶 header，只帶用得到的那幾把；`AiPanel.tsx`、`ReaderPage.tsx`、`SpeechSettings.tsx` 原本看 `configured` 的地方改看瀏覽器；升級後的「建議換 key」提示；各功能的「這台裝置還沒設 key」與連到 `/settings`。
7. **CLI**：`think article translate`（與指令說明）讀 `THINK_ANTHROPIC_KEY`／`THINK_OPENAI_KEY`／`THINK_GOOGLE_KEY`；`docs/cli.md`、`skills/think-space-translate/SKILL.md`。更新 `cli/test/cli-translation.test.ts`。
8. **e2e**：設計文件的 8 個情境（新增 `ai-keys` 情境放 1–4、7，5 加進 `ai-canvas`，6 加進 `podcast`，8 加進 `privacy`），並把既有用到 key 的 e2e 改成在瀏覽器設 key（`fixtures.ts` 加一個 helper）。
9. **文件**：`CLAUDE.md`、隱私權政策頁與日期、`docs/deploy.md`（access log 會記 header）、`docs/backlog.md`（如有）。
10. 全部跑：`npm test`、`npm run typecheck --workspaces --if-present`、`npm run e2e -w web`（全部情境，含 `perf`、`privacy`）、`bash deploy/test-deploy.sh`。
