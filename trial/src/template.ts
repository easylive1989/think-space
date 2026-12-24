/**
 * What a first visit finds (docs/superpowers/specs/2026-11-19-trial-design.md): a board that says how to use one (with
 * a 文章卡 of the note), a board of reading notes, and a note in a folder, mentioning each other; all made through the app, as the visitor
 * would, so it is what the site makes. No embeds (they need the network) and no images (the trial keeps no files).
 */
import type { Hono } from "hono";
import { SpaceDraft, type FolderRecord, type ArticleRecord, type SpaceRecord } from "@think/shared";
import type { AppEnv } from "../../server/src/http/app";

export const TEMPLATE = {
  welcome: "歡迎試用 Think Space",
  reading: "讀書筆記：快思慢想",
  folder: "試用說明",
  note: "怎麼用 Think Space",
} as const;

const YELLOW = "#fff3a3";
const GREEN = "#caffbf";
const BLUE = "#a0c4ff";
const PINK = "#ffc6ff";

export async function fillTemplate(app: Hono<AppEnv>): Promise<void> {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await app.request(`http://trial${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`the template's ${method} ${path} answered ${res.status}`);
    return (await res.json()) as T;
  };
  const save = (draft: SpaceDraft) => call("PUT", `/api/spaces/${draft.space.id}/elements`, draft.batch());

  const welcome = await call<SpaceRecord>("POST", "/api/spaces", { name: TEMPLATE.welcome });
  const reading = await call<SpaceRecord>("POST", "/api/spaces", { name: TEMPLATE.reading });
  const folder = await call<FolderRecord>("POST", "/api/folders", { name: TEMPLATE.folder });
  const note = await call<ArticleRecord>("POST", "/api/articles", {
    title: TEMPLATE.note,
    folderId: folder.id,
    body: [
      "Think Space 是閱讀與思考的工作區：一個主題一塊白板，讀到的東西放進文件。",
      "",
      "> [!TIP]",
      "> 這段綠色的是有顏色的引言：引言的第一行寫 `[!TIP]` 是綠色，`[!NOTE]` 藍色、`[!WARNING]` 黃色、`[!CAUTION]` 紅色。",
      "",
      "## 白板",
      "",
      `- 打開 [[${welcome.id}|${TEMPLATE.welcome}]]，雙擊便利貼就能打字。`,
      "- 底下的工具列可以新增便利貼、嵌入網頁或 YouTube 影片，也有 Excalidraw 的箭頭、框、圖形與手繪。",
      `- [[${reading.id}|${TEMPLATE.reading}]] 是一塊讀書筆記的例子。`,
      "",
      "## 提到與被提到",
      "",
      "- 在便利貼或筆記裡打 `[[`，可以提到別的白板、卡片或筆記。",
      "- 被提到的地方會列出誰提到它，想法就這樣連起來。",
      "",
      "## 搜尋",
      "",
      "- 左邊的「搜尋」找得到所有白板、卡片與筆記，繁體、簡體都找得到。",
      "",
      "## 收件匣",
      "",
      "- 試用版訂好了幾個網站（報導者、xkcd 等），新文章會出現在「收件匣」。",
      "- 按「閱讀」在收件匣裡讀全文；想留下就「放到文件」，不要就「略過」。",
      "- 30 天沒放到文件的會自己消失。",
      "",
      "## 卡片",
      "",
      "- 左邊的「卡片」列出所有白板上的卡片；每張卡的 ⋯ 可以編輯、刪除，白板上跟著變。",
      "- 文章也能放進白板，變成一張文章卡：在白板裡按「搜尋」找到文章，按「加到這個白板」。",
      "",
      "## 試用版",
      "",
      "- 你的資料只存在這個瀏覽器，不會送到伺服器。",
      "- 想重來，到「設定」的「試用資料」按「清空重來」。",
    ].join("\n"),
  });

  const board = new SpaceDraft(welcome, [], 0);
  const start = board.addFrame({ name: "從這裡開始", x: -40, y: -80, width: 1040, height: 600 });
  const one = board.addCard("sticky", { text: "這是一塊白板：一個主題一塊。\n\n雙擊便利貼就能打字，底下的工具列可以新增便利貼、嵌入網頁或 YouTube。", x: 0, y: 0, width: 260, height: 220, color: YELLOW, frame: start });
  const two = board.addCard("sticky", { text: "用箭頭把想法連起來。\n\n選 Excalidraw 的箭頭工具，從一張卡拉到另一張。", x: 360, y: 0, width: 260, height: 220, color: GREEN, frame: start });
  const three = board.addCard("sticky", { text: `打 [[ 可以提到別的白板、卡片或筆記，像這篇：[[${note.id}|${TEMPLATE.note}]]`, x: 720, y: 0, width: 260, height: 220, color: BLUE, frame: start });
  board.addCard("sticky", { text: `所有東西都搜尋得到：按左邊的「搜尋」，找找「損失規避」，它在 [[${reading.id}|${TEMPLATE.reading}]]。`, x: 180, y: 280, width: 300, height: 180, color: YELLOW, frame: start });
  board.addCard("sticky", { text: "試用版的資料只存在這個瀏覽器。\n\n想重來：設定 › 試用資料 › 清空重來。", x: 560, y: 280, width: 300, height: 180, color: PINK, frame: start });
  board.addArrow(one, two);
  board.addArrow(two, three);
  const more = board.addFrame({ name: "文章卡、收件匣與卡片", x: 1060, y: -80, width: 700, height: 600 });
  const article = board.addArticleCard({ articleId: note.id, x: 1100, y: 0, frame: more });
  const about = board.addCard("sticky", { text: "左邊這張是文章卡：把文件裡的文章放上白板，點標題就打開它。\n\n在白板裡按「搜尋」找到文章，按「加到這個白板」。", x: 1420, y: 0, width: 300, height: 220, color: GREEN, frame: more });
  board.addCard("sticky", { text: "收件匣：試用版訂了幾個網站，新文章在左邊的「收件匣」，留下的放到文件。\n\n卡片：左邊的「卡片」列出所有卡片，可以編輯、刪除。", x: 1100, y: 280, width: 620, height: 180, color: YELLOW, frame: more });
  board.addArrow(about, article);
  await save(board);

  const book = new SpaceDraft(reading, [], 0);
  const ideas = book.addFrame({ name: "快思慢想（康納曼）", x: -40, y: -80, width: 1000, height: 560 });
  const fast = book.addCard("sticky", { text: "系統一：快、直覺、不費力。\n系統二：慢、要專心、會累。", x: 0, y: 0, width: 280, height: 200, color: YELLOW, frame: ideas });
  const loss = book.addCard("sticky", { text: "損失規避：失去的痛苦大於獲得的快樂，大約兩倍。", x: 340, y: 0, width: 280, height: 200, color: PINK, frame: ideas });
  const anchor = book.addCard("sticky", { text: "定錨效應：先看到的數字，會拉著之後的判斷。", x: 680, y: 0, width: 260, height: 200, color: GREEN, frame: ideas });
  book.addCard("sticky", { text: `我的想法：買東西前先問自己，是怕失去，還是真的需要？（回到 [[${welcome.id}|${TEMPLATE.welcome}]]）`, x: 340, y: 260, width: 300, height: 180, color: BLUE, frame: ideas });
  book.addArrow(fast, loss, { label: "系統一的捷徑" });
  book.addArrow(fast, anchor);
  await save(book);
}
