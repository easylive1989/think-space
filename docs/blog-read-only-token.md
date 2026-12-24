# 部落格改用只讀的 API token（2026-11-27）

Think Space 從 2026-11-27 起沒有公開的東西：文章、書、白板都只有擁有者看得到，`/api/public/articles`、`/api/public/books` 拿掉了（404），訪客讀文章、圖片、影片一律拿不到。

部落格（paul-learning.dev，repo `easylive1989.github.io`）在 build 時改成用一把**只能讀的 API token**，以擁有者的身分讀 Think Space。這把 token 只在 build 的機器上（GitHub Actions 的 secret），網站的訪客永遠碰不到 Think Space。

## 1. 在 Think Space 做一把只讀 token

1. 打開 `https://<你的網址>/settings/connections`，在「API token」新增一把，名稱例如「部落格 build」，權限選「只能讀」。
2. token（`tsk_` 開頭）只會顯示一次，複製起來。
3. 在部落格的 repo：Settings → Secrets and variables → Actions → New repository secret，名稱 `THINK_TOKEN`。

只讀 token 能做的事：
- 任何 `GET`（和 `HEAD`）的 `/api/*`，和擁有者看到的一樣。
- `/mcp` 上只能用只讀的工具。
- 其他方法（`POST`、`PATCH`、`PUT`、`DELETE`）一律 `403 {"error":"read_only_token"}`，什麼都不改。

token 外洩時，到同一頁「撤銷」它再做一把新的。

## 2. 決定部落格放哪些東西

以前是逐篇「公開」，現在改成**放在一個資料夾裡就上部落格**：

- 在文件建一個頂層資料夾「部落格」，要發的文章放進去。
- 「部落格」底下的子資料夾就是部落格的分類（以前的 `category`），例如「部落格 / 開發日常」。
- 文章工具列 ⋯ 的「發佈日期與摘要…」照舊填 `publishedOn`、`summary`。沒有 `publishedOn` 的文章可以當作草稿、不發。

書架：每本書照舊有類型、閱讀進度、讀完月份、讀書筆記（ISBN 與備註 2026-12-24 拿掉了）。以前的「放在部落格書架上」開關拿掉了，部落格可以：
- 列出全部的書，或
- 只列某幾個類型的書（在部落格的設定裡寫死類型清單）。

## 3. 部落格 build 要打的 API

每個請求都帶 `Authorization: Bearer $THINK_TOKEN`，網址是 `https://<你的網址>`。

| 要什麼 | 請求 | 回應 |
| --- | --- | --- |
| 資料夾樹 | `GET /api/folders` | `[{ id, name, parentId?, … }]`，找名稱是「部落格」的頂層資料夾與它底下的子資料夾 |
| 一個資料夾的文章 | `GET /api/articles?folder=<資料夾 id>` | 文章清單（不含內文），用 `id` 再讀全文 |
| 一篇文章 | `GET /api/articles/<id>` | `{ id, title, body, format?, publishedOn?, summary?, sourceUrl?, updatedAt, … }`，`body` 是 markdown（`format: "html"` 是 HTML） |
| 書 | `GET /api/listed-books` | `[{ id, title, author?, category?, percent, finishedMonth?, notesArticleId?, coverFileId?, … }]` |
| 圖片 | `GET /api/files/<id>/display`（封面可用 `/thumb`） | 圖片本身 |
| 影片 | `GET /api/videos/<id>` | 影片本身（支援 `Range`） |

文章裡的圖片與影片寫成 `![說明](/api/files/<id>/display)`、`![說明](/api/videos/<id>)`。訪客已經拿不到這些網址，所以部落格 build 時要**下載下來、放進部落格自己的靜態檔**，再把 markdown 裡的網址換掉（例如 `/media/<id>.webp`）。

以前 `/api/public/*` 幫部落格做、現在要部落格自己做的事：
- **提及**：內文裡的 `[[id|顯示文字]]` 以前會拿掉訪客看不到的標籤。現在部落格要自己處理：指到另一篇也在「部落格」資料夾的文章就換成那篇的連結，其他的只留顯示文字。
- **讀書筆記**：書的 `notesArticleId` 只在那篇文章也在「部落格」資料夾時才連過去。
- **不要帶出去的欄位**：`folderId`、`playedTo`、`bookId` 等只給部落格自己用，不要寫進產生的網頁。
- **封面**：以前部落格不帶書的封面；現在要不要放由部落格決定（有 `coverFileId` 就能下載）。

## 4. 範例（Node 18+）

```js
const BASE = "https://<你的網址>";
const headers = { authorization: `Bearer ${process.env.THINK_TOKEN}` };
const get = async (path) => {
  const res = await fetch(`${BASE}${path}`, { headers });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res;
};

const folders = await (await get("/api/folders")).json();
const root = folders.find((f) => !f.parentId && f.name === "部落格");
const blogFolders = [root, ...folders.filter((f) => f.parentId === root.id)];
const posts = [];
for (const folder of blogFolders) {
  for (const item of await (await get(`/api/articles?folder=${folder.id}`)).json()) {
    const article = await (await get(`/api/articles/${item.id}`)).json();
    if (!article.publishedOn) continue; // 草稿
    posts.push({ ...article, category: folder === root ? undefined : folder.name });
  }
}
const books = await (await get("/api/listed-books")).json();
// 圖片：body 裡每個 /api/files/<id>/display 下載成檔案，再換掉網址
```

## 5. 換的順序

部署之後 `/api/public/*` 是 404。部落格已經上線的網頁是靜態的，照樣在；只有**下一次 build** 會失敗或變空。所以下一次要發文之前：

1. 做好只讀 token，放進部落格 repo 的 secret `THINK_TOKEN`。
2. 把要發的文章搬進「部落格」資料夾（子資料夾是分類）。
3. 部落格改成上面的做法，重新 build。

以前哪些文章是公開的，資料庫裡的 `articles.is_public` 還留著（沒有人讀寫），需要的話可以請 Claude 從那一欄列出清單，再搬進「部落格」資料夾。
