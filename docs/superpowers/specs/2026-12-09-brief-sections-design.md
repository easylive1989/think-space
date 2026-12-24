# AI 逐段大意

2026-12-09，Paul 的要求：「讓 AI 除了在上方有一個總結之外，也產生這種逐段總結，他可以是在文章旁邊，也可以直接插入在文章裡面」。Paul 看過 demo 後說「按照你建議」。

## 決定

| 問題 | 決定 |
|---|---|
| 放哪裡 | 看空間自動換（`.reader-main` 的 container query，≥ 980px）：寬的時候大意在文章左邊的欄（220px），對齊每一段的開頭，往下讀時這段的大意 sticky 停在上方，正在讀的那段 `aria-current`、顏色深一點；文章往右讓出左欄。窄的時候（窄的桌機、開著旁邊的面板、手機）是插在每一段前面的淡紫條 |
| 何時產生 | 同一個「AI 簡介」按鈕一起寫；短的文章（不到 1,500 字或不到 4 個區塊，`wantsGists`）不寫 |
| 開關 | AI 簡介框的「逐段大意」勾選，存在這台裝置（localStorage `think.reader.gists`，`reader/gist-toggle.ts`）；設定 › AI 的「AI 簡介」多「同時寫逐段大意」（預設開，`meta` 的 `brief.sections`，關的時候存 `off`；`GET`／`PUT /api/settings/brief` 的 `sections`） |
| Prompt | 不另外給：規則固定（`domain/brief-sections.ts` 的 `SECTIONS_SYSTEM`），語言跟著 AI 簡介的 prompt（放在 `<instructions>`） |
| 分段 | AI 依內容分：文章切成區塊（`shared/src/brief-sections.ts` 的 `gistBlocks`，照 `articleParts`），一行一個編號送去，AI 一行回一段 `編號 \| 小標 \| 大意`（`readSections`：編號要遞增、在這份裡，小標最多 40 字、大意最多 200 字，最多 40 段） |
| 逐字稿 | 區塊開頭是 `**m:ss**` 的記下時間，大意顯示時間範圍；AI 簡介框（與文件的摘要）有「逐段大意 · N 段」清單，點了捲到那一段 |
| 長文 | 每 4 萬字（`GIST_WINDOW`，在區塊邊界）一份分別問，最多同時 3 份，接起來（`joinSections`） |
| 儲存 | `articles.brief_sections`（schema v58，JSON `{ model, at, sections: [{ title, gist, anchor, at? }] }`），`ArticleRecord.briefSections`。`anchor` 是那段第一個區塊的字（NFKC、去掉空白）的前 40 字；畫的時候用 `placeGists` 照順序以前 24 字找回區塊，找不到的那段不顯示。不是編輯：`version`、`updatedAt`、收件匣的 30 天都不變（`AnyArticleRepository.setBriefSections`） |
| 放到文件 | 跟著文章，和 AI 簡介一樣；文件的閱讀頁照樣有左欄或插入的條，同一個開關 |
| 不影響 | 大意不是文章的內容：不進搜尋、提及、匯出、翻譯、版本歷史；插在文章裡的 `.gist-slot` 不算畫線的字（`article-anchor.ts` 的 `NOT_WORDS`） |
| 失敗 | 簡介與大意一起跑（`Promise.allSettled`）：簡介成功、大意失敗時存簡介，進度是 `failed` 帶 `sections: true`，框裡寫「逐段大意沒寫成」與「再試一次」（`POST /api/articles/<id>/brief?sections=1`，只重寫大意；文章太短 409 `too_short`） |
| 誰能用 | 照 AI 簡介：只有擁有者（訪客同一個 401、只讀 token 403），試用版沒有 |

## 畫面

`reader/ArticleGists.tsx`：在每段開頭的元素前插一個 `.gist-slot`，用 portal 畫 `.gist-rail > aside.gist-note`（「本段大意」、時間範圍、小標、大意）；`ResizeObserver` 量出每段的高度（`--gist-h`）讓左欄的 sticky 停在那一段裡；`.reader-main` 捲動時算出正在讀的那段。

## e2e

`npm run e2e -w web -- inbox-gists`：寬的時候在左欄對齊、往下讀時跟著走與標出目前的、清單跳到那段、窄的時候插在段落前、開關（重新整理後還在）、文章改過找不到的不顯示、短文章與設定關掉不寫、長文分份、大意失敗只重寫大意、文章裡的指示不照做、放到文件後還在且畫線照樣對、手機不能左右滑、英文。隱私在 `privacy`。
