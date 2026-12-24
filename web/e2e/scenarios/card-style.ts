import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator, Page } from "playwright-core";
import sharp from "sharp";
import { buildBoardCard } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { card, createSpace, embed, fakeThirdParties, getElements, putElements } from "../fixtures";

// One look for every card (docs/superpowers/specs/2026-11-18-unified-cards-design.md): the same corners and shadow,
// no border, and nothing drawn behind a card by Excalidraw's canvas. Rectangle, ellipse and plain text cards are gone:
// one that is still written (an old tab, an old undo) is saved as a sticky note. (What the database held is turned when
// the server opens it: server/test/db.test.ts.)

const SHOTS = process.env.E2E_SHOTS;
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const PAGE = "https://example.com/a";

const look = (loc: Locator) => loc.evaluate((el) => {
  const s = getComputedStyle(el);
  return { radius: s.borderTopLeftRadius, shadow: s.boxShadow, border: `${s.borderTopWidth} ${s.borderRightWidth} ${s.borderBottomWidth} ${s.borderLeftWidth}` };
});
const background = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);

/** a rectangle, ellipse or plain text card as the canvas wrote it before 2026-11-18 */
function oldCard(shape: "rectangle" | "ellipse" | "text", text: string, at: { x: number; y: number }, more: Record<string, unknown> = {}) {
  const c = card("sticky", text, at);
  return {
    ...c,
    data: {
      ...c.data, width: 240, height: shape === "text" ? 60 : 140, strokeColor: "transparent", backgroundColor: "transparent",
      customData: { kind: "sticky", shape, ...more },
    },
  };
}

/** the colour of the screen one pixel inside a card's top left corner: outside its rounded corner, so the board's */
async function cornerOf(page: Page, loc: Locator): Promise<number[]> {
  const b = (await loc.boundingBox())!;
  const png = await page.screenshot({ clip: { x: Math.round(b.x) + 1, y: Math.round(b.y) + 1, width: 1, height: 1 } });
  return [...(await sharp(png).removeAlpha().raw().toBuffer())];
}

async function open(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}

export async function run(h: Harness) {
  const other = await createSpace(h, "另一個白板");
  const S = await createSpace(h, "卡片的樣子");
  await putElements(h, S, [
    card("sticky", "一張便利貼", { x: 0, y: 0 }),
    embed(VIDEO, "一段影片", { x: 500, y: 0 }),
    embed(PAGE, "一個網頁", { x: 500, y: 400 }),
    buildBoardCard({ spaceId: other, x: -100, y: 300, index: "a9" }),
  ]);
  const made = await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: "一段畫線", source: "一本書" }) });
  const highlight = ((await made.json()) as { highlight: { id: string; version: number } }).highlight;
  equal((await h.api(`/api/spaces/${S}/highlights`, { method: "POST", body: JSON.stringify({ highlightId: highlight.id, center: { x: -300, y: 100 } }) })).status, 200, "quote card placed");

  const page = await h.newPage({ loggedIn: true });
  await fakeThirdParties(page);
  await open(page, h, S);
  const sticky = page.locator(".card.sticky", { hasText: "一張便利貼" });
  const quote = page.locator(".card.quote", { hasText: "一段畫線" });
  const video = page.locator(".embed.youtube");
  const web = page.locator(".embed.web");
  const board = page.locator(".board-card");
  for (const c of [sticky, quote, video, web, board]) await visible(c);

  // 1. the four kinds of card have the same corners and shadow, and no border
  const first = await look(sticky);
  equal(first.radius, "10px", "a sticky note's corners");
  equal(first.shadow !== "none", true, "a sticky note has a shadow");
  equal(first.border, "0px 0px 0px 0px", "a sticky note has no border");
  for (const [name, c] of [["quote", quote], ["video", video], ["web page", web], ["board", board]] as const) {
    equal(await look(c), first, `the ${name} card looks like a sticky note`);
  }
  // Excalidraw draws nothing behind a card: outside the rounded corner is the board, not the note's yellow or its grey line
  const [r, g, b] = await cornerOf(page, sticky);
  equal(r! > 225 && g! > 225 && b! > 225, true, `the board shows at a sticky note's corner (got ${r},${g},${b})`);

  // 2. a highlight's card is a paper of its colour, with no bar beside it; the colour follows the highlight
  equal(await background(quote), "rgb(255, 243, 163)", "a yellow highlight's card");
  const changed = await h.api(`/api/highlights/${highlight.id}`, { method: "PATCH", body: JSON.stringify({ base: highlight.version, color: "green" }) });
  equal(changed.status, 200, "colour changed");
  await open(page, h, S);
  await eventually(() => background(quote), "rgb(202, 255, 191)", "a green highlight's card");
  equal((await look(quote)).border, "0px 0px 0px 0px", "no bar beside the quote");

  // 3. a sticky note being typed into has the blue outline, round like the card
  const at = (await sticky.boundingBox())!;
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
  const editing = page.locator(".card.sticky.editing");
  await visible(editing);
  const outline = await editing.evaluate((el) => { const s = getComputedStyle(el); return { style: s.outlineStyle, width: s.outlineWidth, radius: s.borderTopLeftRadius }; });
  equal(outline, { style: "solid", width: "2px", radius: "10px" }, "the outline of a card being edited");

  // 4 + 6. a rectangle, ellipse or plain text card that is still written shows as a sticky note: its fill as its paper
  // (white with none), a frame card's words still centred (what is stored: shared/test/elements.test.ts,
  // server/test/http-elements.test.ts)
  await page.keyboard.press("Escape");
  const O = await createSpace(h, "舊的框卡");
  const rect = oldCard("rectangle", "矩形舊卡", { x: 0, y: 0 }, { fill: "#caffbf", fontSize: 18 });
  const ellipse = oldCard("ellipse", "圓形舊卡", { x: 320, y: 0 }, { textAlign: "left" });
  const plain = oldCard("text", "純文字舊卡", { x: 640, y: 0 });
  await putElements(h, O, [rect, ellipse, plain]);
  const saved = async (id: string) => (await getElements(h, O)).find((e) => e.id === id)!;
  await open(page, h, O);
  const wasRect = page.locator(".card.sticky", { hasText: "矩形舊卡" });
  const wasEllipse = page.locator(".card.sticky", { hasText: "圓形舊卡" });
  const wasPlain = page.locator(".card.sticky", { hasText: "純文字舊卡" });
  for (const c of [wasRect, wasEllipse, wasPlain]) {
    await visible(c);
    equal(await look(c), first, "a card that was a frame looks like a sticky note");
  }
  equal([await background(wasRect), await background(wasEllipse), await background(wasPlain)],
    ["rgb(202, 255, 191)", "rgb(255, 255, 255)", "rgb(255, 255, 255)"], "their papers on the board");
  const classes = (loc: Locator) => loc.evaluate((el) => ["align-center", "align-left", "valign-middle", "valign-top"].filter((c) => el.classList.contains(c)));
  equal(await classes(wasRect), ["align-center", "valign-middle"], "a rectangle card's words stay centred");
  equal(await classes(wasEllipse), ["align-left", "valign-middle"], "the alignment it chose stays");
  equal(await classes(wasPlain), ["align-left", "valign-top"], "plain text started top left");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-style-old-cards.png` });

  // 7. a shared card: an old tab's write to one copy leaves both copies the same sticky note
  equal((await h.api(`/api/spaces/${other}/cards`, { method: "POST", body: JSON.stringify({ from: ellipse.id }) })).status, 200, "shared into the other board");
  const mine = await saved(ellipse.id);
  const stale = await h.api(`/api/spaces/${O}/elements`, { method: "PUT", body: JSON.stringify({
    upserts: [{ id: ellipse.id, kind: "sticky", text: "圓形舊卡，舊分頁改的", base: mine.version, data: { ...(mine.data as any), backgroundColor: "transparent", customData: { kind: "sticky", shape: "ellipse", fill: "#ffc6ff" } } }],
    deletes: [],
  }) });
  equal(stale.status, 200, "the old tab's write is taken");
  const copy = (await getElements(h, other)).find((e) => e.text === "圓形舊卡，舊分頁改的");
  const both = [await saved(ellipse.id), copy!].map((e) => [e.text, (e.data as any).backgroundColor, (e.data as any).customData]);
  equal(both[0], ["圓形舊卡，舊分頁改的", "#ffc6ff", { kind: "sticky", textAlign: "center", verticalAlign: "middle" }], "the copy written to");
  equal(both[1], both[0], "the other copy");

  // 8. the cards of the rest of the site have the same corners and shadow, and no border
  const paperBook = await (await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title: "一本紙本書" }) })).json();
  equal(typeof paperBook.id, "string", "a book to show");
  const feed = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>部落格</title><link>http://127.0.0.1/</link>
      <item><title>一篇新文章</title><link>http://127.0.0.1/a</link><guid>a</guid></item></channel></rss>`);
  });
  feed.listen(0, "127.0.0.1");
  await new Promise((r) => feed.once("listening", r));
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: `http://127.0.0.1:${(feed.address() as AddressInfo).port}/feed.xml` }) })).status, 201, "subscribed");
  } finally { feed.close(); }
  const elsewhere: [path: string, name: string, selector: string][] = [
    ["/cards", "a card on the wall", ".wall-card-face"],
    ["/spaces", "a board in the list", ".board-tile"],
    ["/books", "a book", ".book-cover:not(.new-book)"],
    ["/inbox", "an inbox entry", ".inbox-item"],
  ];
  const sitewide = async (p: Page, where: string) => {
    for (const [path, name, selector] of elsewhere) {
      await p.goto(`${h.baseUrl}${path}`);
      const c = p.locator(selector).first();
      await visible(c);
      equal(await look(c), first, `${where}: ${name} looks like a sticky note`);
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/card-style-${where}-${name}.png` });
    }
  };
  await sitewide(page, "desktop");

  // 9. the same on a phone
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await fakeThirdParties(phone);
  await sitewide(phone, "phone");
  await open(phone, h, O);
  const onPhone = phone.locator(".card.sticky", { hasText: "矩形舊卡" });
  await visible(onPhone);
  equal(await look(onPhone), first, "phone: a card on the board");
  equal(await background(onPhone), "rgb(202, 255, 191)", "phone: its paper");
}
