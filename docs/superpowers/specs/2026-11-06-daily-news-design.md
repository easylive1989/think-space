# 每日新聞看板：設計（2026-11-06，Paul 已確認）

## 目標
登入後打開 `/` 看到「今天的新聞」看板；新聞由 Paul 本機的 AI 程式用 `think` CLI（沿用 `THINK_API_TOKEN` 的 Bearer 認證）張貼上來。收件匣照舊在導覽列的「收件匣」（`/inbox`）。

## 一則新聞長什麼樣（提案）
- `title`（必填）、`url`（選填，http/https）、`summary`（選填，markdown，幾段話）、`source`（選填，例如「Reuters」）、`topic`（選填，例如「AI」「台灣」「財經」，看板依它分欄）、`imageUrl`（選填，從原站載入、lazy、不帶 referrer，和收件匣的圖一樣不下載到伺服器）
- `day`：屬於哪一天（預設是台北時間的今天，CLI 可用 `--day 2026-11-06` 指定）
- 同一天同一個 `url` 只存一則（AI 重跑不會重複；再貼一次就更新內容）

## 畫面
- `/`（擁有者）：最上面是日期與「‹ 前一天 / 後一天 ›」，下面依 `topic` 分區、每區一張張新聞卡（標題、來源、摘要、圖）。點標題開原網址（新分頁）。
- 每張卡有「存到閱讀」：用既有的存網址流程（`importArticle`）存到「未分類」，存過顯示「已存」。
- 「複製連結」：把原網址複製到剪貼簿，按了變「✓ 已複製」約 2 秒（沒有 url 的新聞不顯示）。
- ⋯ 裡有「刪除」（AI 貼錯時用）。
- 當天還沒有新聞：顯示「今天還沒有新聞」和最近有新聞的那一天的連結。
- 網址可指定日期：`/news/2026-11-05`。
- 導覽列不加項目：擁有者的 logo（桌機 ribbon 最上面、手機 header）改回可以點，點了回 `/` 新聞看板；在看板上時 logo 有選取的外框。
- 訪客的 `/` 照舊是 `VisitorLanding`，不打新聞 API。

## API 與 CLI
- `POST /api/news`（一次可貼多則：`{ day?, items: [...] }`）、`GET /api/news?day=`、`GET /api/news/days`（有新聞的日期）、`DELETE /api/news/<id>`。只有擁有者／token，訪客同一個 401。
- CLI：
  - `think news post --title … --url … --summary … --source … --topic …`（一則）
  - `think news post --file news.json`（一次一批，給 AI 程式用最方便）
  - `think news list [--day]`、`think news delete <id>`
- `skills/` 加一份給 AI 的說明（JSON 格式、怎麼貼）。

## 資料
- SQLite 新表 `news_items`（schema v27），不同步到 Notion，跟著整個資料庫備份到 R2。
- 張貼日起 7 天後自動清掉（伺服器定時 prune）；要留的「存到閱讀」變文章。
- 搜尋：先不進全域搜尋（新聞是一次性的）。

## Paul 已決定（2026-11-06）
1. 不同步 Notion，新聞留一週就清掉。
2. 依 topic 分區。
3. 導覽列不加，按 logo 回新聞頁。

## 樣張
- 在 project 的 `daily-news/` 資料夾：`新聞看板-桌機.png`、`新聞看板-手機.png`

## 預計新增的 e2e 測試（`npm run e2e -w web -- news`）
1. **CLI 張貼後首頁看得到**：用 token 經 `think news post --file` 貼 3 則（兩個 topic），擁有者打開 `/` 看到今天的日期、依 topic 分兩區、標題連到原網址、來源與摘要都在。
2. **同網址不重複**：同一天再貼一次同網址（改了摘要），看板仍只有一則、摘要是新的。
3. **切換日期**：貼一則到昨天，按「前一天」看到它、網址變 `/news/<昨天>`；直接開那個網址也一樣；沒有新聞的日子顯示空狀態與「最近有新聞的那天」連結。
4. **存到閱讀**：按「存到閱讀」（e2e 用本機網頁，`IMPORT_ALLOW_PRIVATE`），卡片變「已存」，閱讀區的未分類出現那篇文章。
5. **複製連結**：按「複製連結」後剪貼簿是那則的網址、按鈕顯示「已複製」；沒有 url 的新聞沒有這個按鈕。
5b. **刪除**：刪掉一則後重新整理就不見了。
6. **導覽**：在收件匣點 logo（桌機 ribbon、手機 header）回到 `/` 新聞看板；導覽列的「收件匣」仍開 `/inbox`。
9. **一週後清掉**：伺服器時間往後撥 8 天（或直接塞舊資料）後，舊的新聞不見、`GET /api/news/days` 也不列那天。
7. **隱私**（加進 `privacy` 情境）：訪客打 `GET/POST/DELETE /api/news*` 都是同一個 401；訪客開 `/` 只看到 `VisitorLanding`、沒有打 `/api/news`。
8. **效能**（看看要不要）：50 則新聞的看板 1 秒內畫好。

## 實作備註
- 「已存」不另外記：每次讀看板時用新聞的網址找閱讀區的文章（`findBySourceUrl`），不管是從看板、擴充功能還是 CLI 存的都算。
- 摘要是 markdown，但畫面只顯示成純文字（`markdownAsText`），不畫 HTML。
- 「一週後清掉」的 e2e 沒辦法撥伺服器的時間，改成檢查：一週前的日子 CLI 貼不進去、看板在第 7 天沒有「前一天」；真的刪掉的規則在單元測試（`server/test/http-news.test.ts`）。
- 效能（50 則 1 秒內）這次沒有加進 perf 情境。
