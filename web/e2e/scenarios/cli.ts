import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { syncLight, uploadEbook } from "../fixtures";
import { makePdf } from "../book-fixtures";

// the think CLI and the canvas working on the same space: what the CLI makes behaves like what the canvas makes,
// and neither silently overwrites the other

const dir = mkdtempSync(join(tmpdir(), "e2e-cli-"));
const write = (name: string, content: string) => { const p = join(dir, name); writeFileSync(p, content); return p; };

async function think(h: Harness, args: string[], stdin?: string) {
  const r = await h.think(args, { stdin });
  if (r.code !== 0) throw new Error(`think ${args.join(" ")} failed (${r.code}): ${r.stderr}`);
  return r.json;
}
const read = (h: Harness, space: string) => think(h, ["read", space, "--full"]);
const byId = async (h: Harness, space: string) => new Map<string, any>((await read(h, space)).elements.map((e: any) => [e.id, e]));
const raw = async (h: Harness, space: string, id: string) =>
  (await (await h.api(`/api/spaces/${space}/elements`)).json()).elements.find((e: any) => e.id === id);
/** like visible(), with a longer wait for things that arrive on a timer */
const appears = (loc: ReturnType<Page["locator"]>, ms: number) => loc.first().waitFor({ state: "visible", timeout: ms });
/** the navigation's light is yellow, and says why */
const conflicted = (page: Page) => syncLight(page, "warning").and(page.locator('[aria-label*="已在其他地方更新"]'));
/** where a card is once it stays put: a space opens and then zooms to show all of it */
const centerOf = async (page: Page, text: string) => {
  const card = page.locator(".card", { hasText: text }).first();
  let b = (await card.boundingBox())!;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    const next = (await card.boundingBox())!;
    if (next.x === b.x && next.y === b.y && next.width === b.width) break;
    b = next;
  }
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, right: b.x + b.width * 0.8 };
};
async function typeInto(page: Page, text: string, typed: string) {
  const c = await centerOf(page, text);
  // toward its right: the first click opens the card's settings on the left, which can cover a card near that edge
  await page.mouse.dblclick(c.right, c.y);
  await visible(page.locator(".card-editor .tiptap"));
  await page.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), undefined, { timeout: 5000 });
  await page.keyboard.press("End");
  await page.keyboard.type(typed);
  await page.mouse.click(1380, 860);
}

export async function run(h: Harness) {
  // 1. the CLI builds a space: a frame holding two sticky notes, an arrow, a captioned SVG
  const space = (await think(h, ["space", "create", "CLI 與畫布"])).space.id as string;
  const plan = [
    { op: "add", type: "frame", ref: "f", name: "第一章", x: 0, y: 0, width: 1000, height: 600 },
    { op: "add", type: "sticky", ref: "s", title: "偏誤", text: "錨定效應", x: 40, y: 80, frame: "f" },
    { op: "add", type: "sticky", ref: "c", text: "概念\n錨定：第一個數字", x: 400, y: 80, width: 500, height: 400, frame: "f" },
    { op: "add", type: "arrow", ref: "a", from: "s", to: "c" },
  ];
  const built = await think(h, ["apply", space, "-"], JSON.stringify(plan));
  const [frameId, stickyId, cardId, arrowId] = built.ids as [string, string, string, string];
  const svg = write("diagram.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#fff"/><text x="20" y="110" font-size="40">兩個系統</text></svg>');
  const image = await think(h, ["add", "image", space, "--file", svg, "--title", "兩個系統的圖", "--x", "1100", "--y", "0"]);
  const fileId = (await raw(h, space, image.ids[0])).data.fileId as string;

  // 便利貼的標題 (2026-12-10): given with apply, read back by think read, changed and taken off by think update
  const titledRead = async () => (await read(h, space)).elements.find((e: { id: string }) => e.id === stickyId);
  equal([(await titledRead()).title, (await titledRead()).text], ["偏誤", "錨定效應"], "the CLI's sticky with its title");
  await think(h, ["update", space, stickyId!, "--title", "認知偏誤"]);
  equal((await titledRead()).title, "認知偏誤", "title changed by the CLI");
  await think(h, ["update", space, stickyId!, "--title", ""]);
  equal("title" in (await titledRead()), false, "title taken off by the CLI");

  // 2. the owner's canvas shows all of it
  const page = await h.newPage({ loggedIn: true });
  const imageLoaded = page.waitForResponse((r) => r.url().endsWith(`/api/files/${fileId}/display`));
  await page.goto(`${h.baseUrl}/s/${space}`);
  await visible(page.locator(".card", { hasText: "錨定效應" }));
  await visible(page.locator(".card", { hasText: "概念" }));
  equal((await imageLoaded).status(), 200, "the CLI's image loads on the canvas");
  const hits = await (await h.api(`/api/search?q=${encodeURIComponent("兩個系統的圖")}`)).json();
  equal(JSON.stringify(hits).includes(image.ids[0]), true, "the image title is searchable");

  //    dragging the sticky brings the CLI's arrow along (and the canvas's save is not a conflict)
  const before = (await raw(h, space, arrowId!)).data;
  const s = await centerOf(page, "錨定效應");
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(s.x, s.y + i * 8);
  await page.mouse.up();
  await eventually(async () => {
    const after = (await raw(h, space, arrowId!)).data;
    return JSON.stringify(after.points) !== JSON.stringify(before.points) || after.y !== before.y;
  }, true, "arrow moved with the card");

  //    what is typed on the canvas is what the CLI reads
  await typeInto(page, "概念", "（改）");
  await eventually(async () => (await byId(h, space)).get(cardId)?.text, "概念\n錨定：第一個數字（改）", "edit on the canvas saved");

  // 3. the CLI changes the card while the canvas is open: the canvas says so, and keeps the CLI's version
  await think(h, ["update", space, cardId!, "--text", "概念\nCLI 改寫的版本"]);
  await appears(page.locator(".canvas-stale"), 20_000);
  let puts = 0;
  page.on("request", (r) => { if (r.method() === "PUT") puts++; });
  await typeInto(page, "概念", " 畫布的修改");
  await appears(conflicted(page), 15_000);
  equal((await byId(h, space)).get(cardId).text, "概念\nCLI 改寫的版本", "the CLI's version is kept");
  const settled = puts;
  await page.waitForTimeout(3000);
  equal(puts, settled, "the canvas does not keep retrying the conflicted card");
  //    reloading would discard that unsaved edit: the notice's button asks first, and "no" keeps the page
  // answered as it opens: the click does not return while a confirm is up
  let asked = "";
  page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
  await page.locator(".canvas-stale button", { hasText: "重新整理" }).click();
  equal(asked.includes("修改沒有儲存"), true, "reloading asks about the lost edit");
  await page.waitForTimeout(500);
  await visible(page.locator(".canvas-stale"));

  // 4. after a reload the canvas has the CLI's version, nothing left unsaved, and everything is still connected
  await page.reload();
  await visible(page.locator(".card", { hasText: "錨定效應" }));
  await visible(page.locator(".card", { hasText: "CLI 改寫的版本" }));
  equal(await page.locator(".card", { hasText: "畫布的修改" }).count(), 0, "the edit that lost is gone after reloading");
  await visible(syncLight(page, "saved"));
  const now = await byId(h, space);
  equal([now.get(arrowId!).from, now.get(arrowId!).to], [stickyId, cardId], "arrow still bound to both cards");
  equal([now.get(stickyId!).frameId, now.get(cardId!).frameId], [frameId, frameId], "both cards still in the frame");

  // 5. a card the CLI deleted is not brought back by a tab that still shows it
  const stale = await h.newPage({ loggedIn: true });
  await stale.goto(`${h.baseUrl}/s/${space}`);
  await visible(stale.locator(".card", { hasText: "錨定效應" }));
  await think(h, ["delete", space, stickyId!]);
  await typeInto(stale, "錨定效應", "還在嗎");
  await appears(conflicted(stale), 15_000);
  const left = await byId(h, space);
  equal(left.has(stickyId!), false, "the deleted card stays deleted");
  equal(left.has(arrowId!), false, "its arrow went with it");

  // 6. an item of the library (素材庫) placed by name in a frame: think read sees it there, and on the canvas it goes
  //    with the frame when the frame is dragged
  await libraryItem(h);

  // 7–8. Excalidraw's own elements, and images for articles
  await nativeElements(h);
  await articleImages(h);

  // 9. without --yes (as a person runs it) what the CLI changes waits for the owner's yes; with it, it writes at once
  await proposing(h);

  // 10. the 書庫 and 畫線: read a book, highlight in it, put the highlight on a board (a proposal unless --yes)
  await booksAndHighlights(h);

  // 11. embeds are not cards (2026-12-10): think card place refuses one, and nothing is added
  const from = (await think(h, ["space", "create", "嵌入的白板"])).space.id as string;
  const to = (await think(h, ["space", "create", "另一個白板"])).space.id as string;
  const added = await think(h, ["add", "embed", from, "--url", "https://example.org/talk", "--title", "演講", "--x", "0", "--y", "0"]);
  const refused = await h.think(["card", "place", added.ids[0], "--space", to]);
  equal(refused.code !== 0, true, "think card place refuses an embed");
  equal(refused.stderr.includes("只有便利貼能放進多個 space"), true, `says why (${refused.stderr})`);
  equal((await read(h, to)).elements.length, 0, "nothing added to the other board");
}

/** docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md: the CLI's cases */
async function booksAndHighlights(h: Harness) {
  const pdf = await uploadEbook(h, makePdf({ pages: 5, title: "CLI 的書" }), { title: "CLI 的書" });
  const books = await think(h, ["books"]);
  equal(JSON.stringify(books).includes(pdf.id), true, "think books lists it, with its file");
  const text = await think(h, ["book", "read", "CLI 的書", "--from", "2"]);
  equal([text.unit, text.total, text.parts.map((p: any) => p.n)], ["page", 5, [2, 3, 4, 5]], "think book read: from page 2 on");
  equal(text.parts[0].text.includes("標記2"), true, "…with what is on them");

  const made = await think(h, ["highlight", "add", "--book", pdf.id, "--color", "blue", "標記3。"]);
  equal([made.where, made.color], ["p.3", "blue"], "think highlight add: found on page 3");
  const missing = await h.think(["highlight", "add", "--book", pdf.id, "書裡沒有的字"]);
  equal([missing.code, missing.json?.error], [1, "quote_not_found"], "a quote not in the book: nothing made");

  // (drawn in the reader as the connector's add_highlights are, by the same locate: connector's books cases)
  const page = await h.newPage({ loggedIn: true });

  const space = (await think(h, ["space", "create", "CLI 的畫線白板"])).space.id as string;
  const quotes = async () => ((await (await h.api(`/api/spaces/${space}/elements`)).json()).elements as any[]).filter((e) => e.kind === "quote").map((e) => e.cardId);
  const waits = await h.think(["highlight", "place", made.id, "--space", space], { proposes: true });
  equal([waits.code, waits.json.proposed.places], [0, 1], "think highlight place proposes");
  equal(await quotes(), [], "nothing on the board yet");
  const direct = await h.think(["highlight", "place", made.id, "--space", space, "--yes"], { proposes: true });
  equal([direct.code, direct.json.proposed], [0, undefined], "--yes places it at once");
  equal(await quotes(), [made.id], "the highlight's card is on the board");
  await page.goto(`${h.baseUrl}/s/${space}`);
  await visible(page.locator(".card", { hasText: "標記3" }));
  await page.close();
}

/**
 * The CLI as a person runs it (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7): `think article update`
 * and `think apply` propose, say so with where to say yes, and write nothing; the site shows the proposal as the CLI's
 * and applies it. --yes writes at once.
 */
async function proposing(h: Harness) {
  const waiting = async () => (await (await h.api("/api/proposals")).json()).waiting as { id: string; scope: string; scopeId: string; places: number; source?: string }[];
  const stored = async (id: string) => (await (await h.api(`/api/articles/${id}`)).json()).body as string;
  const id = (await think(h, ["article", "create", "CLI 等同意的筆記", "--text", "原本的內容"])).article.id as string;

  // think article update: proposed, with the address; the article is as it was
  const proposed = await h.think(["article", "update", id, "--base", "1", "--text", "CLI 提議的內容"], { proposes: true });
  equal([proposed.code, proposed.json.proposed.places, proposed.json.proposed.url], [0, 1, `${h.baseUrl}/read/${id}`], "think article update proposes");
  equal([proposed.stderr.includes("還沒有寫入"), proposed.stderr.includes("--yes")], [true, true], "…and says so, and how to write at once");
  equal(await stored(id), "原本的內容", "nothing written");
  equal((await waiting()).map((p) => [p.scopeId, p.places, p.source]), [[id, 1, "CLI"]], "it waits, as the CLI's");
  // on the site: said as the CLI's, applied there
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${id}`);
  const strip = page.getByRole("status").filter({ hasText: "CLI 提議了 1 處修改，還沒有改這篇" });
  await strip.getByRole("button", { name: "看差異" }).click();
  await page.locator(".proposal-review").getByRole("button", { name: "全部套用" }).click();
  await eventually(() => stored(id), "CLI 提議的內容", "applied on the site");
  // --yes: written at once
  const direct = await h.think(["article", "update", id, "--base", "2", "--text", "CLI 直接寫的內容", "--yes"], { proposes: true });
  equal([direct.code, direct.json.proposed, direct.stderr], [0, undefined, ""], "--yes proposes nothing");
  equal(await stored(id), "CLI 直接寫的內容", "written at once");

  // think apply: the same on a board
  const space = (await think(h, ["space", "create", "CLI 等同意的白板"])).space.id as string;
  const live = async () => ((await (await h.api(`/api/spaces/${space}/elements`)).json()).elements as { text: string }[]).map((e) => e.text).sort();
  const plan = JSON.stringify([{ op: "add", type: "sticky", text: "CLI 提議的便利貼", x: 0, y: 0 }]);
  const waits = await h.think(["apply", space, "-"], { stdin: plan, proposes: true });
  equal([waits.code, waits.json.proposed.places, waits.json.proposed.url], [0, 1, `${h.baseUrl}/s/${space}`], "think apply proposes");
  equal(await live(), [], "the board is as it was");
  equal((await h.think(["read", space], { proposes: true })).json.proposed, true, "think read: as proposed");
  await page.goto(`${h.baseUrl}/s/${space}`);
  const toast = page.getByRole("status").filter({ hasText: "CLI 提議了 1 處修改，還沒有改這個白板" });
  await toast.getByRole("button", { name: "看差異" }).click();
  await page.getByRole("region", { name: "AI 的提議" }).getByRole("button", { name: "全部套用" }).click();
  await eventually(live, ["CLI 提議的便利貼"], "applied on the site");
  await visible(page.locator(".card", { hasText: "CLI 提議的便利貼" }));
  const again = await h.think(["apply", space, "-", "--yes"], { stdin: JSON.stringify([{ op: "add", type: "sticky", text: "CLI 直接放的", x: 300, y: 0 }]), proposes: true });
  equal([again.code, again.json.proposed], [0, undefined], "think apply --yes proposes nothing");
  equal(await live(), ["CLI 提議的便利貼", "CLI 直接放的"], "written at once");
  equal(await waiting(), [], "nothing waits at the end");
  await page.close();
}

/** case 6 of docs/superpowers/specs/2026-11-19-native-elements-images-cli-mcp-design.md */
async function nativeElements(h: Harness) {
  const space = (await think(h, ["space", "create", "CLI 的流程圖"])).space.id as string;
  const built = await think(h, ["apply", space, "-"], JSON.stringify([
    { op: "add", type: "sticky", text: "定位", x: 0, y: -300 },
    { op: "add", type: "shape", ref: "r", shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "步驟一", fill: "yellow" },
    { op: "add", type: "text", ref: "t", text: "旁註", x: 400, y: 0, color: "blue" },
    { op: "add", type: "line", points: [[0, 200], [200, 250]], stroke: "gray" },
    { op: "add", type: "draw", points: [[0, 300], [10, 310], [25, 302]] },
    { op: "add", type: "arrow", from: "t", to: "r", label: "說明" },
  ]));
  const [, rect, rectLabel, text, line, draw, arrow, arrowLabel] = built.ids as string[];
  const read = await byId(h, space);
  equal(read.size, 6, "think read: six elements (labels are their shapes')");
  equal([read.get(rect!).shapeType, read.get(rect!).label, read.get(rect!).fill], ["rectangle", "步驟一", "yellow"], "think read: the rectangle");
  equal([read.get(text!).text, read.get(text!).stroke], ["旁註", "blue"], "think read: the text");
  equal([read.get(line!).shapeType, read.get(line!).points], ["line", [[0, 200], [200, 250]]], "think read: the line");
  equal(read.get(draw!).shapeType, "freedraw", "think read: the drawing");
  equal([read.get(arrow!).from, read.get(arrow!).to, read.get(arrow!).label], [text, rect, "說明"], "think read: the arrow");

  // on the canvas: dragging the rectangle takes its label and the arrow along
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/s/${space}`);
  await centerOf(page, "定位");
  const box = (await page.locator(".card", { hasText: "定位" }).first().boundingBox())!;
  const scale = box.width / 200;
  const from = { x: box.x + 20 * scale, y: box.y + (15 + 300) * scale };
  const was = { rect: (await raw(h, space, rect!)).data, label: (await raw(h, space, rectLabel!)).data, arrow: (await raw(h, space, arrow!)).data };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x, from.y + i * 12);
  await page.mouse.up();
  await eventually(async () => {
    const dy = (await raw(h, space, rect!)).data.y - was.rect.y;
    return [dy > 0, (await raw(h, space, rectLabel!)).data.y - was.label.y === dy];
  }, [true, true], "the rectangle moved with its label");
  const arrowNow = (await raw(h, space, arrow!)).data;
  equal(JSON.stringify([arrowNow.x, arrowNow.y, arrowNow.points]) !== JSON.stringify([was.arrow.x, was.arrow.y, was.arrow.points]), true, "the arrow followed");
  equal((await raw(h, space, arrowLabel!)).data.containerId, arrow, "the arrow keeps its label");
  await page.close();
}

/** case 7: think file upload, and an article's local images uploaded as it is created */
async function articleImages(h: Harness) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#caffbf"/></svg>`;
  const uploaded = await think(h, ["file", "upload", write("chart.svg", svg), "--title", "圖表"]);
  equal(uploaded.markdown, `![圖表](/api/files/${uploaded.id}/display)`, "think file upload prints its markdown");
  equal((await h.api(`/api/files/${uploaded.id}/display`)).status, 200, "the upload is there");

  const notes = join(dir, "notes");
  mkdirSync(join(notes, "pics"), { recursive: true });
  writeFileSync(join(notes, "pics", "a.svg"), svg);
  writeFileSync(join(notes, "notes.md"), "# 有圖的筆記\n\n![圖](pics/a.svg)\n");
  const created = await think(h, ["article", "create", "CLI 的圖文筆記", "--file", join(notes, "notes.md")]);
  const src = /\]\((\/api\/files\/[A-Za-z0-9_-]+\/display)\)/.exec(created.article.body)?.[1];
  equal(typeof src, "string", "the local image now points at its upload");
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${created.article.id}`);
  const img = page.locator(`.article-read img[src="${src}"]`);
  await visible(img);
  await eventually(async () => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), true, "the reader shows the image");
  await page.close();

  // an image that is not there: nothing is written
  writeFileSync(join(notes, "broken.md"), "![不見了](pics/missing.png)\n");
  const before = (await (await h.api("/api/articles")).json()).length;
  const r = await h.think(["article", "create", "壞掉的筆記", "--file", join(notes, "broken.md")]);
  equal([r.code !== 0, r.stderr.includes("missing.png")], [true, true], "a missing image fails the command, saying which");
  equal((await (await h.api("/api/articles")).json()).length, before, "no article written");
}

async function libraryItem(h: Harness) {
  const item = { id: "lib-db", name: "資料庫", status: "unpublished", created: 1, elements: [
    { id: "box", type: "rectangle", x: 0, y: 0, width: 160, height: 120, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff",
      fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 1, version: 1, versionNonce: 1,
      index: "a0", isDeleted: false, groupIds: [], frameId: null, boundElements: [{ id: "label", type: "text" }], updated: 1, link: null, locked: false },
    { id: "label", type: "text", x: 60, y: 47, width: 40, height: 25, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
      fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 2, version: 1, versionNonce: 2,
      index: "a1", isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false,
      text: "DB", originalText: "DB", fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: "box", autoResize: true, lineHeight: 1.25 },
  ] };
  const current = await (await h.api("/api/library")).json();
  equal((await h.api("/api/library", { method: "PUT", body: JSON.stringify({ items: [item], base: current.version }) })).status, 200, "the library saved");
  const listed = await think(h, ["library", "--query", "資料"]);
  equal(listed.map((i: { id: string; placeable: boolean }) => [i.id, i.placeable]), [["lib-db", true]], "think library");

  const space = (await think(h, ["space", "create", "CLI 的素材"])).space.id as string;
  const built = await think(h, ["apply", space, "-"], JSON.stringify([
    { op: "add", type: "frame", ref: "f", name: "架構", x: 0, y: 0, width: 800, height: 500 },
    { op: "add", type: "sticky", text: "框裡的服務", x: 40, y: 100, frame: "f" },
    { op: "add", type: "library", item: "資料庫", x: 400, y: 100, frame: "f" },
  ]));
  const [frameId, , boxId, labelId] = built.ids as string[];
  const read = await byId(h, space);
  equal([read.get(boxId!).x, read.get(boxId!).y, read.get(boxId!).label], [400, 100, "DB"], "think read: the item where it was put, its label its box's");
  equal([read.get(boxId!).frameId, (await raw(h, space, labelId!)).data.frameId], [frameId, frameId], "the item is in the frame");

  // dragged by its name, the frame takes the item along
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/s/${space}`);
  await centerOf(page, "框裡的服務"); // waits until the space has zoomed to fit
  const box = (await page.locator(".card", { hasText: "框裡的服務" }).first().boundingBox())!;
  const scale = box.width / 200;
  const name = { x: box.x - 40 * scale + 12, y: box.y - 100 * scale - 10 };
  const was = (await raw(h, space, boxId!)).data.x as number;
  const frameWas = (await raw(h, space, frameId!)).data.x as number;
  await page.mouse.move(name.x, name.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(name.x + i * 10, name.y);
  await page.mouse.up();
  await eventually(async () => {
    const dFrame = (await raw(h, space, frameId!)).data.x - frameWas;
    const dItem = (await raw(h, space, boxId!)).data.x - was;
    return dFrame > 0 && dFrame === dItem;
  }, true, "the item moved with its frame");
  await page.close();
}
