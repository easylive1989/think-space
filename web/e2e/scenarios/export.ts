import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { buildArrow, buildCard, buildEmbed, buildLoopLink, buildLoopNode, buildMindNode, buildPageCard } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { createSpace, getElements, putElements, uploadImage, uploadPdfArticle } from "../fixtures";
import { makePdf } from "../book-fixtures";

// 匯出所有資料 (2026-11-18, docs/superpowers/specs/2026-11-18-data-export-design.md): 設定 › 同步與備份 downloads the
// whole account as a zip of files other tools open

const SHOTS = process.env.E2E_SHOTS;
const post = async (h: Harness, path: string, body: unknown) =>
  (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json() as Promise<any>;

/** every file in a zip: its path and its text (Python's zipfile, which checks every CRC as it reads) */
const UNZIP = `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({i.filename: z.read(i).decode("utf-8", "replace") for i in z.infolist()}, ensure_ascii=False))
`;
export const unzip = (file: string): Record<string, string> =>
  JSON.parse(execFileSync("python3", ["-I", "-c", UNZIP, file], { maxBuffer: 1 << 28 }).toString());

/** presses 匯出所有資料 and saves what the browser downloads; the zip's files by their path under its one folder */
export async function exportFromSettings(page: Page, site: string): Promise<{ name: string; files: Record<string, string> }> {
  await page.goto(`${site}/settings/backup`);
  const section = page.getByRole("region", { name: "匯出資料" });
  await visible(section);
  const download = page.waitForEvent("download");
  await section.getByRole("button", { name: "匯出所有資料" }).click();
  const got = await download;
  const file = join(mkdtempSync(join(tmpdir(), "think-export-")), got.suggestedFilename());
  await got.saveAs(file);
  const all = unzip(file);
  const root = Object.keys(all)[0]!.split("/")[0]!;
  equal(Object.keys(all).every((p) => p.startsWith(`${root}/`)), true, "everything in one folder");
  return { name: got.suggestedFilename(), files: Object.fromEntries(Object.entries(all).map(([p, text]) => [p.slice(root.length + 1), text])) };
}

export async function run(h: Harness) {
  // what the owner has: an article in a folder within a folder, a note, a whiteboard with a sticky note, an embed and
  // an arrow between them, a highlight, a book, a subscription, a shape in the library; and a whiteboard and an
  // article deleted
  const folder = await post(h, "/api/folders", { name: "讀書" });
  const sub = await post(h, "/api/folders", { name: "心理學", parentId: folder.id });
  const png = await sharp({ create: { width: 120, height: 80, channels: 3, background: "#c84" } }).png().toBuffer();
  const imageId = await uploadImage(h, png, "image/png");
  // 文章的書籤: its picture is one of the site's
  const bookmarkImage = await uploadImage(h, await sharp({ create: { width: 160, height: 100, channels: 3, background: "#48c" } }).png().toBuffer(), "image/png");
  const other = await post(h, "/api/articles", {
    title: "另一篇", body: `第二篇的內文，根號 $\\sqrt{a}$\n\n$$\\frac{1}{2}$$\n\n> [!BOOKMARK] https://example.com/page\n> ![](/api/files/${bookmarkImage}/display)\n> **書籤的標題**\n> 書籤的說明`,
  });
  // a 互動頁 (a skill's HTML), in the article and on the whiteboard
  const pageRes = await h.api("/api/pages", { method: "POST", body: "<!doctype html><title>引擎剖面</title><p>引擎</p><script>1</script>" });
  equal(pageRes.status, 201, "a 互動頁 uploaded");
  const htmlPage = await pageRes.json();
  const note = await post(h, "/api/articles", {
    title: "思考 / 快與慢", folderId: sub.id,
    body: `見 [[${other.id}|另一篇]] 與 {{red|紅色的字}}\n\n![一張圖](/api/files/${imageId}/display)\n\n![引擎剖面](/api/pages/${htmlPage.id})\n`,
  });
  const gone = await post(h, "/api/articles", { title: "刪掉的文章", body: "不該出現" });
  // what AI 生成 proposed and nobody applied (2026-12-02) is not the owner's content yet: not exported
  const asked = await (await h.api(`/api/articles/${other.id}/ai`, {
    method: "POST", headers: { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY },
    body: JSON.stringify({ text: `改 工具：${JSON.stringify([{ name: "insert_in_article", input: { text: "AI 提議的字-ZQXP" } }])}`, files: [] }),
  })).json();
  await eventually(async () => (await (await h.api(`/api/articles/${other.id}/ai/threads/${asked.threadId}`)).json()).jobs[0].proposal?.status, "pending", "a proposal waits");
  // what waits in the inbox is not exported (2026-11-24): it is not kept until it is put in 文件
  await post(h, "/api/inbox/articles", { title: "收件匣裡的", body: "收件匣的內文-ZQXI" });
  equal((await h.api(`/api/articles/${gone.id}`, { method: "DELETE" })).status, 204, "an article deleted");

  // 文件裡上傳的 PDF (2026-12-05): its file, under its title in its folder
  await uploadPdfArticle(h, makePdf({ pages: 2, title: "心理學講義", salt: "export" }), { title: "心理學講義", words: "講義的字", folderId: sub.id });

  const space = await createSpace(h, "我的白板");
  const card = buildCard({ kind: "sticky", text: "便利貼上的想法", title: "想法", x: 0, y: 0, index: "a0" });
  const embed = buildEmbed({ url: "https://example.com/page", title: "一個網頁", x: 400, y: 0, index: "a1" });
  const { arrow, from, to } = buildArrow({ from: card, to: embed, index: "a2" });
  const pageCard = buildPageCard({ pageId: htmlPage.id, title: "白板上的引擎", x: 0, y: 600, index: "a3" });
  await putElements(h, space, [from, to, arrow, pageCard]);
  // a 心智圖 (2026-11-26): a node with a child, and one mentioning an article
  const map = await post(h, "/api/spaces", { name: "讀書心智圖", kind: "mindmap" });
  const centre = (await (await h.api(`/api/spaces/${map.id}/elements`)).json()).elements[0].id as string;
  const chapter = buildMindNode({ text: "第一章", parent: centre, order: "a1" });
  await putElements(h, map.id, [
    chapter, buildMindNode({ text: "重點", parent: chapter.id, order: "a1" }),
    buildMindNode({ text: `延伸 [[${other.id}|另一篇]]`, parent: centre, order: "a2" }),
  ]);
  // a 系統循環圖 (2026-11-26): a loop of two (one link −, delayed) named, and a variable whose words mention an article
  const loops = await post(h, "/api/spaces", { name: "讀書的迴路", kind: "loops" });
  const loopChart = (await getElements(h, loops.id)).find((e) => e.kind === "chart")!;
  await putElements(h, loops.id, [
    buildLoopNode({ id: "exportRead", text: "閱讀量", order: "a1" }),
    buildLoopNode({ id: "exportIdea", text: `想法 見 [[${other.id}|另一篇]]`, order: "a2" }),
    buildLoopLink({ id: "exportOn", from: "exportRead", to: "exportIdea", order: "a3" }),
    buildLoopLink({ id: "exportBack", from: "exportIdea", to: "exportRead", order: "a4", sign: "-", delay: true }),
    { ...loopChart, data: { type: "loop", loops: { "exportBack exportOn": { name: "飽和" } } } },
  ]);
  const deletedSpace = await createSpace(h, "刪掉的白板");
  equal((await h.api(`/api/spaces/${deletedSpace}`, { method: "DELETE" })).status, 204, "a whiteboard deleted");
  // 文章裡的白板 (2026-11-27): boards embedded in a note link to their files, named by them
  await post(h, "/api/articles", { title: "有白板的筆記", body: `> [!BOARD] [[${space}|]]\n\n> [!BOARD] [[${map.id}|]]\n\n> [!BOARD] [[${deletedSpace}|]]` });

  equal((await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: "手打的一段畫線", source: "某本紙本書 p.12" }) })).status, 201, "a highlight typed in");
  // 待辦 (2026-12-30): one to do, one done
  await post(h, "/api/todos", { text: "把第三章畫成圖" });
  const did = await post(h, "/api/todos", { text: "重看第一章" });
  equal((await h.api(`/api/todos/${did.id}`, { method: "PATCH", body: JSON.stringify({ base: 1, state: "done", result: "重點是速度" }) })).status, 200, "a todo done");
  await post(h, "/api/listed-books", { title: "原子習慣", author: "James Clear", category: "習慣" });
  // a subscription (to a feed served here) and a shape kept in the Excalidraw library
  const blog = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>匯出的部落格</title><link>http://127.0.0.1/</link>
      <item><title>一篇</title><link>http://127.0.0.1/e1</link><guid>e1</guid></item></channel></rss>`);
  });
  blog.listen(0, "127.0.0.1");
  await new Promise((r) => blog.once("listening", r));
  const feedUrl = `http://127.0.0.1:${(blog.address() as AddressInfo).port}/feed.xml`;
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: feedUrl }) })).status, 201, "a feed subscribed to");
  } finally {
    blog.close();
  }
  const shelf = await (await h.api("/api/library")).json();
  equal((await h.api("/api/library", { method: "PUT", body: JSON.stringify({ items: [LIBRARY_ITEM], base: shelf.version }) })).status, 200, "a shape in the library");

  // 1. the owner presses 匯出所有資料 in 設定 › 同步與備份 and gets the zip, named by the day
  const page = await h.newPage({ loggedIn: true });
  const { name, files } = await exportFromSettings(page, h.baseUrl);
  equal(/^think-space-\d{4}-\d{2}-\d{2}\.zip$/.test(name), true, `the zip's name (${name})`);
  await visible(page.getByRole("status").filter({ hasText: "開始下載了" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/export-desktop.png`, fullPage: true });

  const boards = files["文章/未分類/有白板的筆記.md"] ?? "";
  equal(boards.includes("> [!BOARD] [我的白板](../../白板/我的白板.excalidraw)\n\n> [!BOARD] [讀書心智圖](../../白板/讀書心智圖.md)"), true,
    `the boards embedded in the note: ${boards}`);
  equal(boards.includes("刪掉的白板"), false, "a deleted board is not named");
  equal(Object.entries(files).some(([path, text]) => path.includes("收件匣裡的") || text.includes("收件匣的內文-ZQXI")), false, "no inbox article");

  // 2. articles by their folders, as markdown; mentions of other articles link to their files, colours are words
  const article = files["文章/讀書/心理學/思考 快與慢.md"];
  equal(typeof article, "string", "the article in its folders");
  equal(article!.includes('title: "思考 / 快與慢"'), true, "its title in the front matter");
  equal(article!.includes("見 [另一篇](../../未分類/另一篇.md) 與 紅色的字"), true, "a mention links to the other article");
  equal(files["文章/未分類/另一篇.md"]?.includes("第二篇的內文"), true, "the note without a folder in 未分類");
  equal(files["文章/讀書/心理學/心理學講義.pdf"]?.startsWith("%PDF-"), true, "the PDF article is its file");
  // formulas (文章裡的數學公式) leave as they were written, which GitHub and Obsidian draw
  equal(files["文章/未分類/另一篇.md"]?.includes("根號 $\\sqrt{a}$\n\n$$\\frac{1}{2}$$"), true, `the formulas in the note: ${files["文章/未分類/另一篇.md"]}`);

  // 3. the article's image is in the zip, and the article points at it
  equal(article!.includes(`![一張圖](../../../檔案/${imageId}.webp)`), true, "the image's path in the article");
  equal(typeof files[`檔案/${imageId}.webp`], "string", "the image itself");
  // a bookmark leaves as the quote it is kept as, its picture in the zip too
  equal(files["文章/未分類/另一篇.md"]?.includes(`> [!BOOKMARK] https://example.com/page\n> ![](../../檔案/${bookmarkImage}.webp)\n> **書籤的標題**\n> 書籤的說明`), true,
    `the bookmark in the note: ${files["文章/未分類/另一篇.md"]}`);
  equal(typeof files[`檔案/${bookmarkImage}.webp`], "string", "the bookmark's picture itself");

  // 4. the whiteboard as an Excalidraw file: the sticky note's words in it, the arrow still bound to it
  const board = JSON.parse(files["白板/我的白板.excalidraw"]!);
  equal(board.type, "excalidraw", "an Excalidraw file");
  // its title (便利貼的標題) on a line of its own above them
  equal(board.elements.find((e: any) => e.id === `${card.id}-text`)?.originalText, "想法\n\n便利貼上的想法", "the sticky note's title and words");
  equal(board.elements.find((e: any) => e.id === embed.id)?.link, "https://example.com/page", "the embed's address");
  equal(board.elements.find((e: any) => e.id === arrow.id)?.startBinding?.elementId, card.id, "the arrow bound to the note");

  //    the 互動頁: its file once, linked from the article and from its card on the whiteboard
  equal(files["互動頁/引擎剖面.html"]?.includes("<p>引擎</p>"), true, "the 互動頁 as it was uploaded");
  equal(article!.includes("[引擎剖面](../../../互動頁/引擎剖面.html)"), true, "the article links to the 互動頁");
  const pageBox = board.elements.find((e: any) => e.id === pageCard.id);
  equal(pageBox?.link, "../互動頁/引擎剖面.html", "the page card links to it");

  //    the 心智圖 as markdown: a Mermaid mindmap (mentions by name), then the outline, the article's mention a link to it
  equal(files["白板/讀書心智圖.md"],
    "# 讀書心智圖\n\n```mermaid\nmindmap\n  root(\"讀書心智圖\")\n    n1[\"第一章\"]\n      n2[\"重點\"]\n    n3[\"延伸 另一篇\"]\n```\n\n"
    + "- 讀書心智圖\n  - 第一章\n    - 重點\n  - 延伸 [另一篇](../文章/未分類/另一篇.md)\n", "the mind map as markdown");
  equal(files["白板/讀書心智圖.excalidraw"], undefined, "no Excalidraw file for a mind map");
  //    the 系統循環圖 as markdown: a Mermaid flowchart with each link's sign, its loops, then its variables with their links
  equal(files["白板/讀書的迴路.md"], [
    "# 讀書的迴路", "", "```mermaid", "flowchart LR", '  n1["閱讀量"]', '  n2["想法 見 另一篇"]', '  n1 -->|"+"| n2', '  n2 -->|"− 延遲"| n1',
    "```", "", "## 迴路", "", "- B1 調節 飽和：閱讀量 → 想法 見 [另一篇](../文章/未分類/另一篇.md) → 閱讀量", "", "## 變數", "",
    "- 閱讀量", "  - + → 想法 見 [另一篇](../文章/未分類/另一篇.md)", "- 想法 見 [另一篇](../文章/未分類/另一篇.md)", "  - − 延遲 → 閱讀量", "",
  ].join("\n"), "the loop diagram as markdown");
  equal(files["白板/讀書的迴路.excalidraw"], undefined, "no Excalidraw file for a loop diagram");

  // 5. highlights, books, the library; data.json has it all
  equal(files["畫線/手動畫線.md"]?.includes("> 手打的一段畫線"), true, "the highlight typed in");
  const books = JSON.parse(files["書/books.json"]!);
  equal(books.map((b: any) => [b.title, b.author, b.category]), [["原子習慣", "James Clear", "習慣"]], "the book's info");
  equal(files["訂閱/feeds.opml"]?.includes(`text="匯出的部落格" title="匯出的部落格" xmlUrl="${feedUrl}"`), true,
    `the subscription in the OPML: ${files["訂閱/feeds.opml"]}`);
  equal(files["待辦.md"], "# 待辦\n\n## 要做的\n\n- [ ] 把第三章畫成圖\n\n## 做完了\n\n- [x] 重看第一章\n  - 重點是速度\n", "待辦 as a task list");
  const lib = JSON.parse(files["素材庫/library.excalidrawlib"]!);
  equal([lib.type, lib.libraryItems.map((i: any) => [i.id, i.name, i.elements.map((e: any) => e.type)])],
    ["excalidrawlib", [["lib-export", "匯出的方塊", ["rectangle"]]]], "the library as Excalidraw opens it");
  const data = JSON.parse(files["data.json"]!);
  equal(data.articles.map((a: any) => a.title).sort(), ["另一篇", "心理學講義", "思考 / 快與慢", "有白板的筆記"], "data.json's articles");
  equal(data.spaces.map((s: any) => [s.name, s.kind ?? null]).sort(), [["我的白板", null], ["讀書心智圖", "mindmap"], ["讀書的迴路", "loops"]], "data.json's whiteboards");
  equal(data.htmlPages.map((p: any) => [p.id, p.title]), [[htmlPage.id, "引擎剖面"]], "data.json's 互動頁, without their content");

  equal(data.todos.map((t: any) => [t.text, t.state]), [["把第三章畫成圖", "open"], ["重看第一章", "done"]], "data.json's 待辦");

  // 6. nothing deleted is in it
  equal(Object.keys(files).filter((p) => p.includes("刪掉的")), [], "no deleted whiteboard or article");
  equal(JSON.stringify(data).includes("不該出現"), false, "not even in data.json");
  equal(Object.values(files).some((text) => text.includes("AI 提議的字-ZQXP")), false, "nor what AI only proposed");

  // 7. a phone: the same section, the page never scrolls sideways
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/settings/backup`);
  await visible(phone.getByRole("button", { name: "匯出所有資料" }));
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/export-phone.png`, fullPage: true });
}

/** a shape kept in the library (素材庫) */
const LIBRARY_ITEM = {
  id: "lib-export", name: "匯出的方塊", status: "unpublished", created: 1, elements: [
    { id: "box", type: "rectangle", x: 0, y: 0, width: 160, height: 120, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 1, version: 3, versionNonce: 1, index: "a0",
      isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false },
  ],
};
