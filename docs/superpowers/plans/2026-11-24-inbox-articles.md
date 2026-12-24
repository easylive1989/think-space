# 收件匣裡的文章：實作計畫

設計見 [docs/superpowers/specs/2026-11-24-inbox-articles-design.md](../specs/2026-11-24-inbox-articles-design.md)。分支 `claude/project-thread-wmy322`，每個 task 一個以上的 commit（`feat:`／`test:`／`refactor:`／`docs:`），TDD：先寫會失敗的測試、看它失敗、再實作。每個 task 結束跑 `npm test`、`npm run typecheck --workspaces --if-present`，以及相關的 e2e 情境。前端照 GoogleChrome/modern-web-guidance-src 的指引（語意化元素、`<dialog>`／popover、`:focus-visible`、不阻塞主執行緒）。

## 共用的型別（Task 2 先定好）

`shared/src/model.ts`：

```ts
/** an article still in the inbox (not kept in 文件): what the inbox shows of it */
export interface InboxArticleInfo {
  id: string;
  /** when it came in (or was last translated): it leaves 30 days after */
  inboxSince: number;
  translatedAt?: number;
  format?: "html";
}
export interface InboxItem {
  id: string;            // a feed entry's id, or (origin "saved") the article's id
  origin: "feed" | "saved";
  feedId?: string;       // origin feed
  feedTitle: string;     // origin feed: the subscription's name; saved: 「存網址」 or the --source name
  source?: string;       // origin saved: the --source name (absent: 存網址)
  url: string;           // "" for content sent without an address
  title: string; summary: string; publishedAt?: number; fetchedAt: number;
  audio?: { durationSec?: number }; image?: string; handledAt?: number; articleId?: string;
  article?: InboxArticleInfo; // its full text has been fetched (or it was sent in)
}
export const INBOX_SAVED_SOURCE = "存網址";
export interface InboxSourceCount { source: string | null; unread: number } // null: 存網址
```

`ArticleRecord` 多 `inboxSince?`、`inboxSource?`、`translatedAt?`（只在收件匣的讀取帶）。

## Task 1：「閱讀」改名「文件」、拿掉 badge 與文件裡的翻譯

1. e2e 先改：`reader`（導覽列叫「文件」、沒有未分類 badge）、`translate`（文件裡的文章沒有「翻譯」；翻譯的情境改到 Task 6 的收件匣）。看它們失敗。
2. `web/src/shell/AppRibbon.tsx`、`AppTabBar.tsx`：字、icon（文件）、拿掉 `uncategorized` 的 badge；`shell/unread.ts` 不再為了 badge 讀 `GET /api/articles`，`reportUncategorized` 與 `uncategorizedCount` 拿掉（`ReaderPage.tsx` 的呼叫一起）。
3. `ReaderPage.tsx`：`canTranslate` 與「翻譯」「翻譯成中文」「再試一次」入口、`TranslationBar` 在文件裡拿掉（元件留著給 Task 4 用）；頁首、`document.title` 的「閱讀」。
4. 其他字：`RecentPage.tsx`、`SettingsPage.tsx`、`AuthorizePage.tsx`、`PrivacyPage.tsx`、`landing/index.html`、`trial/src/template.ts` 的「閱讀區」、MCP 的工具說明與 instructions（`mcp/tools.ts`、`write-tools.ts`、`mcp-routes.ts`）、CLI 說明、`extension/` 的字。
5. 伺服器：`POST /api/articles/<id>/translate` 先不擋（Task 6 改成只收收件匣文章，避免 Task 1 和 Task 6 之間 CLI 的 `think article translate` 有一段不能用）。
6. 測試：`web/test` 有用到 `uncategorizedCount` 的改掉；`npm test`、e2e `reader`、`translate`、`visitor`、`settings`。

## Task 2：文章的收件匣狀態（伺服器，沒有畫面）

1. 單元測試先寫（`server/test/domain/article.test.ts`、`server/test/reading-service.test.ts`、新的 `server/test/inbox-articles.test.ts`）：
   - `holdArticle`／`keepArticle`／`inInbox` 的規則（不變量：沒有資料夾、不是公開）。
   - 收件匣文章對 `ReadingService.getArticle`、`listArticles`、`readArticle`（擁有者與訪客）、`updateArticle`、`deleteArticle`、`recordPlayed` 都像不存在；`findBySourceUrl` 兩邊都找得到。
   - 搜尋、`[[` 候選、`lookup`、被提到、最近觀看、匯出、卡片牆、`listPublic` 都沒有它（逐一打 API 的測試，用 `server/test/helpers` 的 app）。
   - `keep` 之後全部都有它（搜尋索引、提及寫進去）。
   - 開資料庫的回滾保護：`inbox_since` 有值但有資料夾或公開的，清成 `NULL`。
2. `server/src/db/schema.ts`：v45（spec 3.1 的四個欄位、兩個 index），`migrate` 最後的回滾保護（照 `turnShapeCardsIntoStickies`）。
3. `domain/article.ts`：`holdArticle`、`keepArticle`、`inInbox`、`NewArticle.inbox?: { source?: string; key?: string }`；`editArticle` 不變。
4. `infrastructure/sqlite/article-repository.ts`：`ARTICLE_COLUMNS` 多欄位；`get`、`list`、`listPublic` 加 `inbox_since IS NULL`；`add` 對收件匣文章不寫 `search_docs`／`element_links`（`indexArticle` 只在文件）；`save` 同理；新增 `findAnyBySourceUrl`（兩邊，原本的 `findBySourceUrl` 改名用它）。
5. 新的 `InboxArticleRepository`（`domain/repositories.ts`、`infrastructure/sqlite/inbox-article-repository.ts`）：`get`、`list({ source? })`、`add`、`save`（譯文）、`keep(id, folderId, now)`（清欄位、寫索引與提及，同一個 transaction）、`drop(id)`（`inbox_since = 0`）、`undrop(id, since)`、`remove(id)`（真的 `DELETE`、`article_played`、`feed_items.article_id`）、`expired(before)`、`byKey(key)`、`pointedAt(id)`（有沒有畫線、提及、文章卡）。
6. 兩邊都要的：`TranslationService`、`TranscriptionService`、`recordPlayed` 拿一個 `AnyArticleRepository`（`get` 兩邊都看、`save` 依狀態寫）。在 `services.ts` 組。
7. 直接查 `articles` 的 SQL 加 `inbox_since IS NULL`：`relations.ts`（`oneArticle`、標題比對、`searchTargets`）、`recent.ts`、`card-wall.ts`（如果有）、`export-service.ts` 的讀取、`file-store.ts` 的 `PUBLIC_ARTICLE_SQL`、`video-store.ts`、`html-page-store.ts`、`listed-book` 的讀書筆記檢查。`grep -n "FROM articles" server/src` 逐一看。
8. `ReadingService`：`keepArticle(id, folderId | null)`（收件匣文章才行，否則 `not_in_inbox`；資料夾不存在 `folder_not_found`）。`POST /api/inbox/articles/<id>/keep`（`{ folderId?: string | null }`，只有擁有者）。
9. `domain/viewer.ts` 的 `canSeeArticle`：收件匣文章對訪客一律看不到（雙重保險）。
10. `trial/`：`npm test -w trial` 要過（它跑伺服器的模組）。

## Task 3：RSS 條目的「閱讀」、放到文件、略過與復原

1. 單元測試：`FeedService.readItem`（抓全文、條目留在 `new`、`article_id` 有值；同網址已在文件時條目變 `saved` 並回那篇）、`keep`、`skipItem` 對有全文的（文章 `inbox_since = 0`）、`unskip`（復原）、`skipFeed` 不動有全文的、`unsubscribe` 時有全文的變成 `saved` 來源的收件匣文章（`inbox_source` 是訂閱名稱）、`inbox()` 帶 `article`、`InboxItem.origin`。
2. `feed-service.ts`：`saveItem`／`clipItem`／`saveEpisode` 改成 `readItem`／`clipItem` 建收件匣文章（`ReadingService` 的 `importArticle`、`clipArticle`、`saveEpisode` 多 `inbox` 參數）；`inbox()` 合併 RSS 條目（`feed_items` 的 `new`）與沒有條目的收件匣文章（`origin: "saved"`，依 `inbox_since`），`inbox_since = 0` 的不列；`sources()` 給側欄的「存網址」與 `--source` 列的數字。
3. `inbox-repository.ts`：`attachArticle(id, articleId)`（只填 `article_id`）、`inbox()` 帶文章的資訊（LEFT JOIN `articles`）。
4. 路由（`feed-routes.ts` 的 `inboxRoutes`）：`POST /api/inbox/<id>/read`（取代 `save`；`save` 帶 `folderId` 的保留給 CLI 舊版：抓了直接放到文件）、`POST /api/inbox/<id>/clip`（留在收件匣）、`POST /api/inbox/<id>/skip`（回 `{ undo: { since } }`）、`POST /api/inbox/<id>/unskip`、`GET /api/inbox/sources`、`POST /api/inbox/articles/<id>/keep`、`POST /api/inbox/articles/<id>/skip`／`unskip`（沒有條目的收件匣文章）。
5. 畫面（`web/src/reader/InboxView.tsx`、`inbox-entry.tsx`、`InboxHandled.tsx`、`inbox-sections.ts`）：卡片按鈕「翻譯（Task 6 才接）／閱讀／放到文件 ▾／略過」、狀態與「還剩 N 天」（剩 3 天橘色）、翻好的原標題（Task 6）、分頁「待處理／已略過／已放到文件」、篩選 chip「全部／有全文」、側欄的「存網址」與 `--source` 列、「放到文件 ▾」選單（新的 `reader/KeepMenu.tsx`：popover，上次的資料夾記在 localStorage `think.inbox.keepFolder`，最後是「未分類」）、略過的提示與「復原」。說明文字換成 spec 5.1 的。
6. e2e：新情境 `web/e2e/scenarios/inbox-articles.ts`（案例 1、5、6、7、9、24、25、26），`feeds` 跟著新按鈕改。

## Task 4：在收件匣裡讀

1. e2e 先寫（案例 2、3、4、8、32、33、35）。
2. `GET /api/inbox/articles/<id>`（擁有者；收件匣文章，帶 `playedTo`、`inboxSince`、`translatedAt`）、`PUT /api/inbox/articles/<id>/played`；`GET /api/articles/<收件匣文章 id>` 對擁有者回 `404` 加 `{ inbox: true }`（只給擁有者，訪客照舊同一個 404），網頁據此轉址。
3. `web/src/reader/InboxArticle.tsx`（lazy，路由 `/inbox/read/:id`）：重用 `ArticleView`、`ArticleVideo`、`ArticleAudio`、`TranscriptionBar`、`played.ts`、`code-highlight`；工具列、提示列、文末的「放到文件／略過」；HTML 文章用 `HtmlArticleView`。不 import TipTap、`space-panel`、`highlights/`。`ArticleView` 若 import 了編輯相關的東西要拆開（看 chunk）。
4. `ReaderPage.tsx`：讀到 `{ inbox: true }` 時 `navigate("/inbox/read/<id>", { replace: true })`；`InboxArticle` 讀到文章已在文件時轉 `/read/<id>`。
5. 手機（`(pointer: coarse)` 或窄螢幕）：底部動作列（`position: sticky; bottom`，`env(safe-area-inset-bottom)`），`shell/areas.ts` 讓 `/inbox/read/*` 在手機不顯示分頁列。
6. 產生逐字稿：`TranscriptionService` 用 `AnyArticleRepository`（Task 2），路由照舊 `/api/articles/<id>/transcribe` 但改成兩邊都收。

## Task 5：30 天到期

1. 單元測試：`FeedService.refreshAll` 之後過期的收件匣文章真的刪掉（`articles` 沒有那列、`article_played`、`feed_items.article_id` 清掉）；翻譯中、產生逐字稿中的跳過；有畫線、提及、文章卡指到的改成放到「未分類」；`inbox_since = 0`（略過）的下一輪刪；放到文件的不動。翻譯完成時 `inbox_since` 與條目的 `fetched_at` 重設。
2. `feed-service.ts` 的 `refreshAll` 最後呼叫 `inboxArticles.expire(now)`（新的 `application/inbox-expiry.ts`，拿 `translation.running(id)`、`transcription.running(id)`）。
3. 隱私權政策（`pages/PrivacyPage.tsx`）加一句、更新日期。
4. e2e：案例 22、23（用 `fixtures` 直接改資料庫的時間，或 `THINK_NOW_OFFSET` 只在非 production 讀；先看現有情境怎麼做時間）。

## Task 6：「翻譯」

1. 單元測試：`TranslationService` 同時最多 2 篇（第 3 篇是 `{ state: "queued" }`）、翻完設 `translated_at` 與重設 `inbox_since`、只收收件匣文章（文件裡的 `not_in_inbox`；`upload` 照舊兩邊都收）。
2. `translation-service.ts`：排隊、`AnyArticleRepository`、`TranslationProgress` 多 `queued`（`shared`）。
3. 畫面：卡片的「翻譯」（沒有全文先 `read`，再 `translate`）、進度輪詢（有在跑的才輪詢，2 秒）、沒有 key（`missingKeys(keysForChoice(settings))`）、長文 `confirm`（`TRANSLATE_CONFIRM_CHARS`）、失敗與「再試一次」、取消、HTML 沒有「翻譯」；`InboxArticle` 的「翻譯」與 `TranslationBar`。
4. CLI `think article translate` 對文件裡的文章印 `not_in_inbox` 的說明。
5. e2e：案例 10–17（`fake-claude`），`ai-providers` 的翻譯改到收件匣。

## Task 7：其他入口

1. 單元測試：`ReadingService.importArticle`／`clipArticle` 沒帶資料夾 → 收件匣（`origin: "saved"`），帶資料夾 → 文件；`addToInbox`（`key` 取代、`key` 已放到文件時新增、HTML 先清、`source` 最多 60 字、沒有 `body` 400）。
2. 路由：`POST /api/inbox/articles`（`articleBodyLimit`）；`/api/articles/clip`、`/import` 的去處。擴充功能（`extension/`）存好後的字「已存到收件匣」。
3. CLI（`cli/src/commands.ts`、`api.ts`）：`think inbox add`、`think inbox keep <id> [--folder]`、`think inbox` 列出收件匣文章與狀態、`think article save` 沒有 `--folder` 進收件匣（說明寫清楚）、`think inbox save` → 留在收件匣（帶 `--folder` 放到文件）。`cli/test` 跟著。
4. MCP：`add_to_inbox`、`keep_article`（寫入）；`list_inbox` 帶狀態；`read_article` 讀得到收件匣文章（`inbox: true`）；`save_url` 沒帶 `folder` 進收件匣；`save_inbox_item` 留在收件匣、帶 `folder` 放到文件。說明文字。
5. skills：`think-space-news` 改用 `think inbox add`；`think-space-research`（與其他 `think article save` 的）帶 `--folder`。
6. e2e：案例 27–31（`clipper`、`connector`、`cli` 情境裡加）。

## Task 8：收尾

1. `CLAUDE.md`（閱讀區 → 文件、收件匣的新規則、隱私的條目）、`AGENTS.md`、`docs/cli.md`、`docs/connector.md`、`docs/extension.md`。
2. 試用版：`trial/src/app.ts` 的收件匣路由（沒有 `POST /api/inbox/articles`、沒有翻譯）、`trial-feeds.ts` 的 `PageClipper`；e2e `trial`。
3. `privacy`、`perf` 情境的新案例；跑全部單元測試、typecheck、全部 e2e。
4. 請獨立的 reviewer（Fable）審整個分支，修完再開 PR。

## 風險

- **漏掉的查詢**讓收件匣文章跑進搜尋、匯出：Task 2 的「逐一打 API」測試是主要防線。
- **翻譯的狀態只在記憶體**：伺服器重開時翻譯中的收件匣文章停在原文，使用者再按一次（和現在一樣）。
- **YouTube 經擴充功能**：`clipItem` 的流程不變，只是去處改了。
- **效能**：收件匣清單多 LEFT JOIN `articles`（只取欄位、不取 `body`）；500 則的清單 1 秒內（`perf`）。

## Fable review 之後的修正（2026-11-24，以這一節為準）

1. **兩個 30 天時鐘對齊：** 條目抓了全文（`attachArticle`）同一個 transaction 把 `feed_items.fetched_at` 設成現在；翻譯完成時也是。`prune` 跳過 `article_id` 指到收件匣文章的條目（條目和文章一起由文章的到期處理）。
2. **略過用新欄位 `inbox_skipped_at`（spec 3.1、3.5 已改）**，不用 `inbox_since = 0`：翻譯完成不復活略過的；`findAnyBySourceUrl` 找到略過中的就清掉並重設 `inbox_since`；「移回收件匣」接回還沒刪的文章；復原是伺服器的 `unskip`，CLI 與 connector 也能用；略過時取消翻譯與逐字稿；`GET /api/inbox/<id>` 對略過中的回 404。
3. **`keepArticle` 不 bump `version`**（翻譯中放到文件要能寫回）；`--key` 換內容要 bump（進行中的翻譯失敗）。兩條都有單元測試。
4. **試用版每個 task 自己顧**：`trial/src/app.ts` 直接用伺服器的路由；新的寫入路由（`POST /api/inbox/articles`）當下加進 404 清單；到期抽成 `expireInbox(now)`，伺服器在 `refreshAll` 最後呼叫、試用版在 `GET /api/inbox` 時呼叫。每個 task 都跑 `npm test -w trial`。
5. **task 順序：** 「文件裡拿掉翻譯」與 e2e `translate` 的改寫搬到 Task 6（Task 1 只改字、badge、icon）。Task 3 與 Task 4 合成一個 task（「閱讀」抓了就要打得開）。
6. **會壞的測試**（各 task 跟著改）：Task 3＋4：e2e `feeds`、`podcast`、`perf`、`privacy`、`reader`、`spaces`、`clipper`；`server/test/http-feeds.test.ts`、`boot.test.ts`；`web/test/inbox-page.test.tsx`、`reader-page.test.tsx`。Task 1：`web/test/app-ribbon.test.tsx`、`app-tab-bar.test.tsx`。Task 6：e2e `translate`、`article-public`、`ai-keys`、`privacy`、`article-html`、`ai-providers`。Task 7：`server/test/http-mcp-write.test.ts`、`cli/test/cli-reading.test.ts`、`web/test/extension.test.ts`、`skills/think-space/SKILL.md`、e2e `export`。
7. **SQL 補上：** `search/search.ts`（JOIN `articles` 的兩處）、`relations.ts`（93、99 行附近）、`highlight-repository.ts`（105 行附近）。回滾保護順手對仍在收件匣的文章 `unindexElement`。
8. **`InboxItem` 是 discriminated union** `{ origin: "feed"; feedId; feedTitle; … } | { origin: "saved"; source?: string; … }`，共同欄位放在 base；不另加 `INBOX_SAVED_SOURCE`（畫面自己寫「存網址」）。**路由一套**：`/api/inbox/<id>/{read,clip,keep,skip,unskip}` 與 `GET /api/inbox/<id>`（讀文章），id 可以是條目或收件匣文章，伺服器先找條目、再找文章。只有摘要的條目直接「放到文件」：伺服器先抓再 keep（YouTube 由網頁先經擴充功能 `clip`，再 `keep`）。
9. **其他：** `think article read`／`translate` 靠清單找名稱，加上收件匣文章（Task 7）；`PATCH sourceUrl` 的 `already_saved` 用 `findAnyBySourceUrl`，指到收件匣文章時照樣擋；帶資料夾的 import 遇到同網址在收件匣：直接 keep 到那個資料夾。
10. **e2e 的時間：** 照 `privacy.ts` 的先例用 better-sqlite3 改 `e2e.db` 的時間，再打 `POST /api/feeds/refresh`；精確邊界放單元測試（注入 `now`）。
11. **簡化：** 一個 SQLite factory 回傳三個 view（文件、收件匣、兩邊都看的 `get`／`save`）；`save` 依 `inboxSince` 決定寫不寫索引。
