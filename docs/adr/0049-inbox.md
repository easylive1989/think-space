# 0049. 收件匣是唯一的待辦區，閱讀改叫文件

- 狀態：採用（略過的送進來的文章留多久，由 [0090](0090-saved-urls-all.md) 部分取代）
- 日期：2026-11-24
- 相關：設計文件 [2026-11-24-inbox-articles-design.md](../superpowers/specs/2026-11-24-inbox-articles-design.md)（[#223](https://github.com/easylive1989/think-space/pull/223)，2026-11-24）

## 背景

還沒決定要不要留的內容只放在一個地方，30 天沒處理就刪掉；文件只放決定留下的。

## 決定與做法

**收件匣是唯一的待辦區（2026-11-24，開發者的要求）：**
- 介面上的「閱讀」改叫「文件」（只改字，網址照舊 `/read`；程式裡仍叫 reading、articles）。文件放使用者寫的筆記與決定留下的文章；**文件沒有 badge、沒有翻譯**，文件裡的「未分類」和一般資料夾一模一樣。
- 收件匣放還沒決定要不要留的：RSS 訂閱帶來的條目、存的網址（Chrome 擴充功能、`think article save`、MCP `save_url` 沒帶資料夾的，側欄「存網址」）、用 CLI／MCP 送進來的任何格式的內容（`think inbox add`、`add_to_inbox`，列在自己的名稱下，例如「每日新聞」）。**30 天內沒「放到文件」就永久刪掉，翻譯過的也一樣**；略過的一小時後（`SKIP_GRACE_MS`，之內「復原」、`think inbox unskip`、MCP `unskip_inbox_item` 拿得回來）在下一次到期時刪掉（2026-12-19 起送進來的略過後留 30 天，見 [0090](0090-saved-urls-all.md)）。
- 資料：收件匣裡的文章就是 `articles` 的一列，`inbox_since`（不是 `NULL` 就在收件匣）、`inbox_source`、`inbox_key`、`translated_at`、`inbox_skipped_at`（schema v45）。`createSqliteArticleStores` 給三個 view：`articles`（只看文件）、`inbox`（`InboxArticleRepository`）、`any`（翻譯、逐字稿兩邊都用）。收件匣文章不進搜尋索引、`[[` 候選、`lookup`（擁有者看是 `deleted`，訪客是 401）、被提到、匯出；「放到文件」（`keepArticle`，不 bump `version`）時才寫索引與提及。規則在 `domain/article.ts` 的 `holdArticle`、`keepArticle`、`skipHeld`、`unskipHeld`。
- 到期：`FeedService.expireInbox`（伺服器在 `refreshAll` 最後、試用版在 `GET /api/inbox` 時）刪掉 `inbox_since` 超過 30 天或略過的文章（硬刪除，連播到哪；條目放開它）；正在翻譯（含排隊中）或轉逐字稿的先不刪；有畫線、提及或文章卡指到的改成放到「未分類」（文章卡與手寫的提及不擋收件匣文章的 id，所以這樣也會讓它留下）。再存一次同網址時，略過中的文章與它的條目一起回到收件匣。條目的 `fetched_at` 在抓了全文、翻譯完成時跟著重設，兩個 30 天對齊。
- API：`GET /api/inbox`（`InboxItem` 是 union：`origin: "feed"` 帶 `feedId`、`feedTitle`，`origin: "saved"` 帶 `source?`；抓了全文的帶 `article: { id, inboxSince, translatedAt?, format? }`；`?source=` 只看送進來的，空字串是「存網址」）、`GET /api/inbox/sources`、`GET /api/inbox/<id>`（讀收件匣文章；已經放到文件的回 404 `{ inDocs: true }`）、`POST /api/inbox/<id>/{read,clip,keep,skip,unskip,restore}`（id 可以是條目或收件匣文章）、`POST /api/inbox/articles`（`{ title?, body, format?: "html", sourceUrl?, source?（最多 60 字）, key? }`，HTML 先清；同一個 `key` 還在收件匣就整篇取代（200 `replaced: true`、`version` +1），已經放到文件的另外新增；別篇用過的 `sourceUrl` 409 `already_saved`）。擁有者 `GET /api/articles/<id>` 讀收件匣文章回 404 `{ inbox: true }`（畫面轉到收件匣），其他文件的 API 都當它不存在。`POST /api/articles/import` 沒帶 `folderId` 放進收件匣、帶了放進文件（同網址已在收件匣就放到那個資料夾）；`POST /api/articles/clip` 一律放進收件匣。全部只有擁有者，訪客同一個 401。
- 翻譯只在收件匣（`translations.start` 對文件的文章 409 `not_in_inbox`，HTML 先回 `html_article`）：一個帳號同時翻 2 篇，其他 `{ state: "queued" }` 排隊；翻完設 `translatedAt`、重設 30 天。`PUT …/translation`（CLI 上傳譯文）兩邊都收，在收件匣的一樣設 `translatedAt`、重設 30 天；訪客讀公開文章不帶 `translatedAt`。
- 畫面：收件匣（`/inbox`）每張卡片有「閱讀」（抓全文、在收件匣裡打開；2026-12-14 起沒抓過的只抓、留在清單，見 [0076](0076-inbox-read-stays.md)）、「翻譯」（沒抓過的先抓；試用版、HTML 文章沒有）、「放到文件 ▾」（選資料夾）、「略過」（可復原），狀態寫「已抓全文」「已翻譯」「翻譯中 n/m…」「排隊翻譯中…」與「還剩 N 天」；側欄有「存網址」與各個送進來的名稱。收件匣裡讀（`/inbox/read/<id>`，`reader/InboxArticle.tsx`；桌機左邊照樣是收件匣的訂閱側欄（2026-11-25，開發者選的：`InboxPage` 的 `reading`、`InboxView` 把清單換成文章，側欄沒有選中的列；手機照舊整頁））**只能讀**：沒有編輯、⋯、右欄、白板面板、提及、畫線、送到白板；有翻譯（`TranslationBar`）、產生逐字稿、播放，上下都有「放到文件」「略過」；手機上動作是固定在底部的一列、沒有分頁列。
- CLI：`think inbox`（帶 `origin`、`article`、`daysLeft`）、`think inbox add`、`think inbox save <id>`（抓全文、留在收件匣；`--folder` 放到文件）、`think inbox keep <id> [--folder]`、`think inbox unskip <id>`、`think article save` 沒有 `--folder` 進收件匣；`article read`／`translate`／`translation set` 也找得到收件匣文章（`inbox: true`）。MCP：`add_to_inbox`、`keep_article`、`unskip_inbox_item`（寫入），`save_inbox_item` 改成抓全文，`list_inbox` 帶狀態，`read_article` 讀得到收件匣文章。
- e2e：`npm run e2e -w web -- inbox-articles`，翻譯在 `translate`，隱私在 `privacy`、`export`。設計見 [docs/superpowers/specs/2026-11-24-inbox-articles-design.md](../superpowers/specs/2026-11-24-inbox-articles-design.md)，計畫見 [docs/superpowers/plans/2026-11-24-inbox-articles.md](../superpowers/plans/2026-11-24-inbox-articles.md)。

- （2026-11-24 拿掉：文件沒有 badge。以下是當時的做法）導覽列的「閱讀」（桌機 ribbon、手機分頁列，2026-11-12，開發者的要求）有 badge 寫「未分類」有幾篇（沒有資料夾的文章，`shell/areas.ts` 的 `uncategorizedCount`，0 篇不顯示），和收件匣的未讀數一起在頁面閒下來、切回分頁、收件匣存或略過後讀 `GET /api/articles`（`shell/unread.ts`）；在閱讀區時由目錄樹的清單直接回報（`reportUncategorized`），新增、搬移、刪除馬上跟著變。e2e 在 `reader`。
