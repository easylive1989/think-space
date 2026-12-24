# 0070. 便利貼的標題

- 狀態：採用
- 日期：2026-12-10

## 背景

「卡片有標題和內文，[[ 提到時就只顯示標題，沒標題才顯示內文」。

## 決定與做法

- 便利貼的標題（2026-12-10，開發者的要求：「卡片有標題和內文，[[ 提到時就只顯示標題，沒標題才顯示內文」）：存在 `customData.title`（一行純文字、最多 `CARD_TITLE_MAX` 100 字，空的就是沒有；`shared/src/links.ts` 的 `cleanCardTitle`、`cardTitle`），不在 `text` 裡，所以共用卡片照 `sharedCardContent` 跟著同步。提及的名稱（`elementLabel`）先用標題，沒有才用內文第一行；`[[` 候選比對標題、有標題的另外帶 `excerpt`（內文第一行）；搜尋索引、卡片牆的搜尋用 `cardFullText`（標題＋內文）。畫布：卡片上方粗體的 `.card-title`，`StickyEditor` 有標題欄（Enter 或 ↓ 到內文，內文開頭按 ↑ 回標題）；卡片牆的編輯對話框有「標題（可以留白）」。CLI `think add sticky --title`、`think update --title`（`""` 拿掉）、`apply` 的 sticky `title`；connector 的 `add_to_space`、`update_card` 收 `title`；`read_space` 列出 `title`；匯出的文字是「標題、空行、內文」。畫線卡不變。e2e：`npm run e2e -w web -- card-title`，也在 `connector`、`cli`、`export`。
