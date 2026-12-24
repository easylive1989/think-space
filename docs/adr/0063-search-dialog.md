# 0063. 搜尋是彈出的搜尋框，不是一頁

- 狀態：部分取代（手機的「搜尋」從分頁列搬到上方，見 [0073](0073-mobile-tab-bar.md)）
- 日期：2026-12-03

## 背景

「搜尋點了就都是這種搜尋框，不需要獨立的一頁」。

## 決定與做法

**搜尋框（2026-12-03，開發者的要求：「搜尋點了就都是這種搜尋框，不需要獨立的一頁」）：**
- 沒有搜尋頁了：桌機 ribbon 與手機分頁列的「搜尋」、Ctrl/⌘+K 在目前這一頁上打開搜尋框（`shell/SiteSearch.tsx`，只有擁有者；`shell/search-event.ts` 的 `openSearch`：頁面有自己的搜尋框（畫布能「加到這個白板」、電子書）就用它的，`onSearchRequest`）。Ctrl/⌘+K 在白板、電子書、問 AI 留給它們自己。
- 搜尋框是原生的 modal `<dialog>`（`search/SearchDialog.tsx`，`closedby="any"`：Esc、點外面、手機的返回都關；背景不捲）。手機（≤ 600px）從頂端垂下、幾乎全寬，觸控螢幕上關閉鈕寫「取消」（沒有 Esc 鍵）。
- `/search?q=` 留著給舊連結：擁有者轉到首頁並打開搜尋框、字填好（訪客照舊 `VisitorLanding`）；結果是一個搜尋的（找不到出處的畫線，`targetHref` 還是 `/search?q=`）用 `followTarget`／`followHref` 在原地打開搜尋框。e2e 在 `search`。
