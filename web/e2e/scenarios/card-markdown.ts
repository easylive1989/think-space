import type { Page, Route } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements } from "../fixtures";

const SHOTS = process.env.E2E_SHOTS;
const ADDRESS = "https://example.com/building-whatsapp";
const outside = (r: Route) => r.fulfill({ contentType: "text/html", body: "<p>外面</p>" });
const cardBox = (page: Page, text: string) => page.locator(".card", { hasText: text });

/** 便利貼的內文是 markdown (2026-12-29): drawn as what it says, edited as what was typed, its links and mentions clickable */
export async function run(h: Harness) {
  const board = await createSpace(h, "讀書會");
  const other = card("sticky", "基礎比工具重要", { x: 0, y: 0 });
  const elsewhere = await createSpace(h, "想法");
  await putElements(h, elsewhere, [other]);
  const text = `## 重點\nTools come and go, but **foundations** dont' go anywhere.\n換一行\n\n- from [Building WhatsApp](${ADDRESS}) by Jean Lee\n- 見 [[${other.id}|基礎]] 與{{red|紅字}}`;
  const note = card("sticky", text, { x: 0, y: 0 });
  const bare = card("sticky", `看 ${ADDRESS}，很好。\n[不安全](javascript:alert(1)) <b>原樣</b> 5~10，3~4`, { x: 420, y: 0 });
  for (const el of [note, bare]) { el.data.width = 360; el.data.height = 300; }
  await putElements(h, board, [note, bare]);
  const stored = async (id: string) => (await getElements(h, board)).find((e) => e.id === id);

  const page = await h.newPage({ loggedIn: true });
  await page.context().route(/^https?:\/\/example\.com\//, outside);
  const windows: Page[] = [];
  page.context().on("page", (p) => windows.push(p));
  /** clicking a link opens its address in a new tab and leaves this page where it is */
  const opensOutside = async (click: () => Promise<void>, what: string) => {
    const before = page.url();
    const n = windows.length;
    await click();
    await eventually(async () => windows.length, n + 1, `${what}: a new tab`);
    await eventually(async () => windows[n]!.url(), ADDRESS, `${what}: its address`);
    equal(await windows[n]!.evaluate(() => window.opener === null), true, `${what}: no hold on this page`);
    await windows[n]!.close();
    equal(page.url(), before, `${what}: this page stays`);
  };

  // 1. drawn as markdown: heading, bold, list, line breaks
  await page.goto(`${h.baseUrl}/s/${board}`);
  const shown = cardBox(page, "Tools come and go");
  await visible(shown);
  equal(await shown.locator("h2").innerText(), "重點", "heading");
  equal(await shown.locator("strong").innerText(), "foundations", "bold");
  equal(await shown.locator("li").count(), 2, "list");
  equal(await shown.locator("p br").count(), 1, "a line break stays one");
  equal(await shown.locator("li .tc-red").innerText(), "紅字", "color in a list");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-markdown-board.png` });

  // 2. [words](address), and an address on its own without the comma after it
  await opensOutside(() => shown.getByRole("link", { name: "Building WhatsApp" }).click(), "a link");
  const plain = cardBox(page, "很好");
  equal(await plain.locator("a.card-link").allInnerTexts(), [ADDRESS], "only the address is a link");
  await opensOutside(() => plain.locator("a.card-link").click(), "an address");

  // 3. what is no markdown, or not safe, stays as typed
  equal((await plain.innerText()).includes("[不安全](javascript:alert(1)) <b>原樣</b> 5~10，3~4"), true, "as typed");

  // 4. a double click edits what was typed; left as it was, nothing is stored
  const version = (await stored(note.id))!.version;
  const box = (await shown.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height - 20);
  const editor = page.locator(".card-editor .tiptap");
  await visible(editor);
  equal((await editor.innerText()).includes(`[Building WhatsApp](${ADDRESS})`), true, "the markdown while editing");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-markdown-editing.png` });
  await page.keyboard.press("Escape");
  await gone(editor);
  equal([(await stored(note.id))!.text, (await stored(note.id))!.version], [text, version], "nothing changed");

  // 5. markdown typed into a note is drawn when the editing ends
  const other2 = (await plain.boundingBox())!;
  await page.mouse.dblclick(other2.x + other2.width / 2, other2.y + other2.height - 20);
  await visible(editor);
  await page.keyboard.press("Enter");
  await page.keyboard.type("- **新的**一項");
  await page.keyboard.press("Escape");
  await visible(plain.locator("li strong", { hasText: "新的" }));
  await eventually(async () => (await stored(bare.id))!.text.endsWith("\n- **新的**一項"), true, "stored as typed");

  // 6. the [[ mention in a list still opens the card it names
  await shown.locator("li a.mention").click();
  await page.waitForURL(`${h.baseUrl}/cards?card=${other.id}`);

  // 7. the card wall draws the same, and a link there opens its page, not the board
  const face = page.locator(".wall-card", { hasText: "Tools come and go" });
  await visible(face.locator("h2", { hasText: "重點" }));
  await opensOutside(() => face.getByRole("link", { name: "Building WhatsApp" }).click(), "a link on the wall");
  if (SHOTS) await face.screenshot({ path: `${SHOTS}/card-markdown-wall.png` });

  // 8. a mention of the note is named by the words of its first line, not its marks
  const article = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "心得", body: `見 [[${note.id}|舊]]` }) })).json();
  await page.goto(`${h.baseUrl}/read/${article.id}`);
  await eventually(() => page.locator(".article-body a.mention").innerText(), "重點 · 讀書會", "named without #");
}
