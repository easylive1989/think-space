---
name: think-space-figures
description: Put what a figure-making skill produced (Minicharts, Anatomy, isometric-explainer, or any skill that writes one self-contained HTML page, a PNG or an SVG) onto a Think Space whiteboard or into an article, with the `think` CLI or the Think Space connector — interactive HTML as a 互動頁 (its scripts run, sandboxed, offline), images as images. Use when the user asks to 把圖表放上白板、把互動圖放進文章、上傳 HTML、放 Minicharts／Anatomy／isometric-explainer 的產出.
---

# 把 skill 畫的圖放進 Think Space

Minicharts、Anatomy、isometric-explainer 這類 skill 在本機（Claude Desktop、Claude Code）畫出來的東西，用 `think` CLI 或 Think Space 的 connector 放上白板或寫進文章。先照 `think-space` skill 設定好 CLI（`think whoami` 能連上），或確定 connector 是「也允許修改」的連線。

## 產出是什麼，放成什麼

| 產出 | 放成 | CLI | connector |
|---|---|---|---|
| 一個自己包好的 HTML（有 script、canvas、WebGL，可以點） | **互動頁** | `think page upload x.html` | `upload_page` |
| PNG、JPEG、WebP | 圖片（也可以當互動頁的封面） | `think file upload x.png` | `upload_image`（`data`） |
| SVG | 圖片（轉成點陣圖，不能點） | `think file upload x.svg` | `upload_image`（`svg`） |
| PDF | 不支援；改請 skill 產出 PNG | | |

## 常見的畫圖 skill

這個 repo 不再附帶畫圖的 skill（2026-12-11 拿掉了 Minicharts、Anatomy、isometric-explainer）；要用的話自己裝在 `~/.claude/skills` 或 Claude Desktop。它們的產出照下面的規則放：

- **Minicharts 的字型從 Google Fonts 載入**，在互動頁裡會被擋，畫面改用系統字型（圖照樣能點）。要原本的字，請它把字型寫成 `@font-face` 的 `data:` URL 內嵌（注意 5 MB 的上限），並拿掉 `fonts.googleapis.com` 的 `<link>`。
- Anatomy 的輸出本來就全部 inline，直接上傳。
- isometric-explainer 上傳它 build 出來的 `index.html`（旁邊的 `index.js` 是給別的網頁嵌入用的，不用上傳）；字型一樣被擋、改用系統字型。

## 互動頁的限制（上傳前先檢查）

互動頁照原樣存、照原樣送回，裡面的 script 會跑，但一律在**隔離的 sandbox** 裡，而且**完全不能連外**：

- 只能是**一個檔案**，最多 5 MB，UTF-8、以 `<` 開頭（`<!doctype html>`、`<html>`）。
- **不能載入任何外部的東西**：CDN 的 script、Google Fonts、外部圖片、`fetch` 都會被擋，畫面會缺字型、缺圖或整個空白。上傳前打開 HTML 搜 `src="http`、`href="http`、`@import`、`fetch(`、`import ... from "http`：有的話先請 skill 改成內嵌（Anatomy 的輸出本來就全部 inline；字型用 `data:` URL；圖片用 `data:` 或 `blob:`）。
- 頁面拿不到網站的 cookie、localStorage、API，也碰不到外面的白板或文章；不能開新視窗、送表單。頁面自己也**不能用 `localStorage`、IndexedDB、cookie**（會丟錯）：要記狀態只能放在記憶體裡，重新載入就沒了。
- 文章裡請照上面的寫法 `![名稱](/api/pages/<id>)`（或本機的 `./x.html`）；其他寫法（`<…>` 包起來的網址、參考式連結、自己寫的 `<iframe>`）訪客看不到。
- 擋不到的：頁面可以把**自己這個框**導到別的網址（`location = …`、點頁面裡的連結）。那時框裡是別的網站，就像嵌入的網頁，碰不到 Think Space 的任何東西；但不要上傳你不信任的 HTML。

## CLI

```
think page upload engine.html                 # 名稱用 HTML 的 <title>
think page upload chart.html --title "每月支出"
```

印出 `{ id, title, bytes, existing, markdown }`。同一個檔案只存一份（再傳一次是 `existing: true`，名稱不變）。

**放上白板**（預設 640×420，可給 `width`、`height`；`file` 直接給本機的 HTML 也行，會先上傳）：

```
think apply <白板> - <<'JSON'
[
  { "op": "add", "type": "page", "file": "engine.html", "coverFile": "engine.png", "x": 0, "y": 0 },
  { "op": "add", "type": "page", "page": "<think page upload 給的 id>", "title": "每月支出", "x": 700, "y": 0, "width": 800, "height": 500 }
]
JSON
```

- `title` 預設是互動頁的名稱；`coverFile`（本機圖檔）或 `cover`（`think file upload` 給的 id）是封面。
- 白板打開時只畫封面與名稱（沒有封面是灰底的 icon），按「開始」才載入頁面；有封面比較好認：Anatomy 可以用它的 `scripts/capture.mjs` 產出 PNG 當封面。

**寫進文章**：markdown 照圖片的寫法，指到本機的 `.html` 會先上傳：

```
![引擎剖面](./engine.html)
```

```
think article create "引擎怎麼運作" --file notes.md
think article update <文章> --file notes.md
```

或把 `think page upload` 印出的 `markdown`（`![名稱](/api/pages/<id>)`）貼進內文。文章裡的互動頁是寬 100%、高 480px 的框。讀不到的本機檔案會讓整個指令失敗、什麼都不寫。HTML 文章（`--html`）裡不能放互動頁。

## connector

1. `upload_page`：`{ html: "<整個 HTML>", title? }`，回 `{ id, title, bytes, markdown }`。參數要把整個 HTML 寫出來，**大的檔案請用 CLI**。
2. 白板：`add_to_space` 的 `{ type: "page", page: <id>, title?, cover?, x, y, width?, height? }`（`cover` 是 `upload_image` 給的 id）。
3. 文章：把 `markdown` 寫進 `create_note` 或 `edit_article` 的內文。

`read_space` 把互動頁卡列成 `{ kind: "page", page, title, cover? }`。

## 誰看得到

互動頁只有擁有者看得到，訪客看到的和不存在一樣。互動頁不能刪除、不能改內容（改了就再上傳一份、換掉卡片或文章裡的 id）；名稱存在卡片上，用 `think apply` 的 `update` 改 `title`。
