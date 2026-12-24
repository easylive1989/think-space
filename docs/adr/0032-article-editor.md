# 0032. 文章編輯器：TipTap、工具列、按完成才存、公式、程式碼上色

- 狀態：採用
- 日期：2026-11-13
- 相關：設計文件 [2026-11-13-article-editor-toolbar-design.md](../superpowers/specs/2026-11-13-article-editor-toolbar-design.md)（[#153](https://github.com/easylive1989/think-space/pull/153)，2026-11-13）；設計文件 [2026-11-30-article-math-design.md](../superpowers/specs/2026-11-30-article-math-design.md)（[#271](https://github.com/easylive1989/think-space/pull/271)，2026-11-30）

## 背景

文章用 markdown 存，編輯器要讓人知道支援哪些格式，也不要打一個字存一次。

## 決定與做法

**文章編輯器：**
- TipTap 3.32 加上表格，存成 markdown（`web/src/cards/markdown.ts` 的 `editorExtensions`、`renderMarkdown`，文章檢視與編輯共用）。
- 編輯工具列（2026-11-13，開發者的要求，讓人知道文章支援哪些格式）：`reader/ArticleToolbar.tsx`，在「完成」那一列下面、跟著固定在頂端：段落格式（內文、標題 1–3 的 `<select>`）、粗體、斜體、刪除線、行內程式碼、文字顏色（選單，`{{red|…}}`）、連結（輸入網址，只收 http(s)、mailto，沒寫協定的補 https://）、提及（插入 `[[`，跳出候選）、項目清單、編號清單、引言、程式碼區塊、分隔線、表格、「圖片／影片」。只放存成 markdown 不會掉的格式；游標所在的格式按鈕 `aria-pressed`。手機上一排左右滑、按鈕 40px。文章編輯器不再在選字時跳出顏色條（卡片照舊）。
- 只有按「完成」或 Ctrl/⌘+S 才存到伺服器（2026-11-13，開發者的要求，不要打一個字存一次）：打字只把草稿存在這台裝置的 localStorage（`reader/article-draft.ts`，`think.articleDraft.<文章 id>`，帶寫草稿時的伺服器版本 `base`，存好就刪），狀態寫「草稿在這台裝置 · 尚未存到伺服器」；編輯時上方照樣是閱讀時那一列（2026-11-29，開發者的要求：目錄、資料夾路徑、⋯、AI 生成、「被提到、畫線與大綱」、白板都留著），只有「編輯」換成存檔狀態與「完成」（`ArticleEditor` 的 `top` 交給 `ArticleTop` 的 `done`）；閱讀時這一列在文章往下捲時固定在頂端（2026-12-02，開發者的要求：`.reader-main > .article-top` 的 `position: sticky`，固定時下面一條線（scroll-state query），高度量成 `--article-top-h` 給 YouTube 影片與 `scroll-padding-top`；e2e 在 `reader`），手機上 ⋯ 裡沒有「編輯」，e2e 在 `agent-article`；在網站裡換文章或換頁時照舊自動存（keepalive）；關分頁或重新整理時有沒存的修改會跳瀏覽器的離開提醒。再打開那篇時閱讀檢視上方有「這篇有還沒存到伺服器的修改」（`ReaderPage.tsx` 的 `DraftOffer`）：「接著編輯」或「丟掉草稿」；「編輯」一律從草稿接著寫；草稿的 `base` 不是最新版時存檔照樣 409 衝突。衝突後編輯器不能再打字，「重新載入最新版本」先 `confirm` 再丟掉草稿；內容和伺服器一樣的草稿當作沒有（不會帶著舊的 `base` 造成假衝突）；標題前後的空白不算修改（伺服器會 trim）。e2e：`npm run e2e -w web -- article-editing`。設計見 [docs/superpowers/specs/2026-11-13-article-editor-toolbar-design.md](../superpowers/specs/2026-11-13-article-editor-toolbar-design.md)。
- 數學公式（2026-11-30，開發者的要求：「文章內可以寫數學公式嗎」，要能顯示 `\sqrt{a}` 的根號）：LaTeX 寫在 `$` 裡，和 GitHub、Obsidian 一樣：行內 `$\sqrt{a}$`、獨立一行置中的區塊 `$$…$$`（一行或 `$$` 換行…換行 `$$`）。規則在 `shared/src/math.ts`（開頭的 `$` 後面不是空白、結尾的 `$` 前面不是空白、後面不是數字，不換行、不跨反引號，`\$` 是錢號；所以 `$100 和 $200`、程式碼裡的不是公式；沒有 `$` 的 `\sqrt{a}` 是一般文字）。只有文章，便利貼沒有。畫法：Temml 0.14.0（版本固定，LaTeX → 瀏覽器原生的 MathML，不用字型檔與 CDN；`trust` 關著，輸出再經 DOMPurify，`cards/math-render.ts`），**只在文章有公式時 lazy 載入**（`cards/math-loader.ts`、`ArticleView` 的 `useMathRenderer`；首頁、畫布、訪客頁、沒有公式的文章不下載，e2e `perf`、`bundle-boundaries`），載入前顯示原文；`renderMarkdown` 的 marked 多 `mathInline`、`mathBlock`（`.math[data-math][data-tex]`），寫錯的是 `.math-error` 紅字原文（滑過看錯誤）。畫線不算公式裡的字（`article-anchor.ts` 的 `NOT_WORDS`）。編輯器：`cards/math-node.ts` 的 `MathInline`、`MathBlock`（存回原來的 `$…$`、`$$…$$`），工具列「公式」（∑，`reader/MathPop.tsx`：LaTeX、行內／獨立一行、即時預覽、套用、移除），點文章裡的公式打開同一個小框改它，直接打 `$…$`（打到結尾的 `$`）變成公式；小框裡連 `$` 一起打的會拿掉 `$`（`$$…$$` 是獨立一行，`shared/src/math.ts` 的 `unwrapMath`），貼上的文字裡的 `$…$`、`$$…$$` 變成行內公式（`MathInline` 的 paste rule，2026-12-01，開發者從聊天複製公式時發現）。翻譯的 `protect` 把公式整段保護；搜尋、大綱、匯出照原文。e2e：`npm run e2e -w web -- article-math`，也在 `perf`、`export`、`translate`。設計見 [docs/superpowers/specs/2026-11-30-article-math-design.md](../superpowers/specs/2026-11-30-article-math-design.md)。
- 程式碼區塊依語言上色（2026-11-11，開發者的要求）：閱讀檢視（擁有者與訪客）用 highlight.js 11.11.1（`lib/common` 的常見語言，版本固定）依 ```` ```python ```` 的語言上色，沒標語言的猜（20,000 字以內、夠像才上色，不然照舊），不認得的語言照舊。`reader/code-highlight.ts` 只在文章有 code block 時才 lazy 載入（`ArticleView.tsx` 的 `useCodeHighlighter`），畫布、卡片、編輯器不上色、不下載；只包 `<span class="hljs-…">`，字不變，畫線位置照舊。顏色是 `styles.css` 的 `--code-*` token。e2e 在 `reader`。
