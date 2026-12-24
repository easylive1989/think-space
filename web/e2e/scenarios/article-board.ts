import type { ArticleRecord } from "@think/shared";
import type { Frame, Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";
import { TO_END } from "../keys";

const SHOTS = process.env.E2E_SHOTS;
const json = async (h: Harness, path: string, init?: RequestInit) => (await h.api(path, init)).json();
const article = async (h: Harness, title: string, body: string) =>
  (await json(h, "/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })) as ArticleRecord;
const setBody = async (h: Harness, id: string, body: string) => {
  const now = (await json(h, `/api/articles/${id}`)) as ArticleRecord;
  await h.api(`/api/articles/${id}`, { method: "PATCH", body: JSON.stringify({ body, base: now.version }) });
};
const newBoard = async (h: Harness, name: string, kind: string) =>
  (await json(h, "/api/spaces", { method: "POST", body: JSON.stringify({ name, kind }) })).id as string;
const embedOf = (id: string) => `> [!BOARD] [[${id}|]]`;

/** Excalidraw, and each special kind's editor: what the reading of an article must not download */
const isExcalidraw = (url: string) => /\/CanvasPage-[\w-]+\.js$|excalidraw/i.test(new URL(url).pathname);
const KIND_CODE: Record<string, RegExp> = {
  mindmap: /\/MindMapPage-[\w-]+\.js$/, loops: /\/LoopDiagramPage-[\w-]+\.js$/,
};
const anyBoardCode = (url: string) => isExcalidraw(url) || Object.values(KIND_CODE).some((re) => re.test(new URL(url).pathname));

/** the frame an embedded board is shown in, once it has its board */
async function frameOf(page: Page, name: string): Promise<Frame> {
  const el = page.locator(`iframe[title="白板「${name}」"]`);
  await visible(el);
  const frame = await (await el.elementHandle())!.contentFrame();
  if (!frame) throw new Error(`no frame for ${name}`);
  return frame;
}

/**
 * 文章裡的白板 (2026-11-27): a board of any kind embedded in an article from the `[[` menu, kept as `> [!BOARD]
 * [[id|]]`; the reader shows its picture, name and kind, and 展開 shows the board read-only in place, downloading
 * that kind's code alone; the board's 被提到 lists the article; renamed or deleted, the article shows so; a phone fits it
 */
export async function run(h: Harness) {
  const free = await createSpace(h, "讀書白板");
  const note = await article(h, "有白板的文章", "第一段");
  await putElements(h, free, [card("sticky", `白板上的便利貼 [[${note.id}|回到文章]]`, { x: 0, y: 0 })]);

  // 1. in the editor, [[ offers the board and 嵌入 puts it in as a block of its own; saved, the article keeps it as
  //    its quote, and the reader shows the board's name and kind without downloading any board's code
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${note.id}`);
  await owner.getByRole("button", { name: "編輯", exact: true }).click();
  const editor = owner.locator(".article-body-editing .ProseMirror");
  await editor.locator("> p", { hasText: "第一段" }).click();
  // the editor reads where the cursor went a moment after the key (TipTap keeps the editor on its element); a key
  // pressed while the editor is still taking the article in is lost, so it is pressed again until the cursor is there
  await eventually(async () => {
    const atEnd = await editor.evaluate((el: any) => el.editor.state.selection.from === el.editor.state.doc.content.size - 1);
    if (!atEnd) { await editor.locator("> p", { hasText: "第一段" }).click(); await owner.keyboard.press(TO_END); }
    return atEnd;
  }, true, "the cursor at the end");
  await owner.keyboard.press("Enter");
  await owner.keyboard.type("[[讀書");
  const row = owner.locator(".mention-menu-item", { hasText: "讀書白板" });
  await visible(row);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-board-menu.png` });
  // the row reads name … kind [嵌入]: the kind sits by the button, everything inside the menu, the Shift+Enter hint in the menu
  const rect = async (l: ReturnType<typeof owner.locator>) => (await l.boundingBox())!;
  const menu = await rect(owner.locator(".mention-menu"));
  const kind = await rect(row.locator(".mention-menu-space"));
  const button = await rect(row.locator(".mention-menu-embed"));
  if (button.x - (kind.x + kind.width) > 12) throw new Error("the board's kind floats away from the embed button");
  if (button.x + button.width > menu.x + menu.width || button.y + button.height > menu.y + menu.height) throw new Error("the embed button spills out of the menu");
  await visible(owner.locator(".mention-menu .mention-menu-foot", { hasText: "Shift+Enter 嵌入" }));
  await row.getByRole("button", { name: "把白板「讀書白板」嵌入文章" }).click();
  await gone(owner.locator(".mention-menu"));
  await visible(editor.locator(".board-embed-edit .board-embed-edit-name", { hasText: "讀書白板" }));
  await editor.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  await eventually(async () => ((await json(h, `/api/articles/${note.id}`)) as ArticleRecord).body.trim(), `第一段\n\n${embedOf(free)}`, "the article keeps the board as its quote");

  const asked: string[] = [];
  owner.on("request", (r) => asked.push(r.url()));
  await owner.goto(`${h.baseUrl}/read/${note.id}`);
  const embed = owner.locator(".article-read .board-embed-card");
  await visible(embed.locator(".board-embed-name", { hasText: "讀書白板" }));
  await visible(embed.locator(".board-embed-kind", { hasText: "白板" }));
  await owner.waitForTimeout(500);
  equal(asked.filter(anyBoardCode), [], "reading the article downloads no board's code");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-board-card.png` });

  // 2. 展開 shows the board in place, read-only (its sticky there, no tools); a mention on it opens in the article's
  //    page; 打開白板 opens the board
  await embed.getByRole("button", { name: "展開", exact: true }).click();
  let frame = await frameOf(owner, "讀書白板");
  await visible(frame.locator(".canvas-page.visitor"));
  await visible(frame.locator(".card", { hasText: "白板上的便利貼" }));
  equal(await frame.getByRole("button", { name: "AI 生成" }).count(), 0, "the embedded board has no AI 生成");
  equal(await frame.locator(".canvas-page .back").count(), 0, "the embedded board has no ←");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-board-expanded.png` });
  await frame.locator(`.card a.mention[data-mention="${note.id}"]`).click();
  await eventually(async () => new URL(owner.url()).pathname, `/read/${note.id}`, "the mention opens in the article's page");
  await owner.goto(`${h.baseUrl}/read/${note.id}`);
  await embed.getByRole("button", { name: "打開白板" }).click();
  await owner.waitForURL(`${h.baseUrl}/s/${free}`);
  await visible(owner.locator(".excalidraw"));

  // 3. each special kind, expanded, shows its board read-only and downloads that kind's code alone (no Excalidraw)
  const mind = await newBoard(h, "閱讀心智圖", "mindmap");
  const loops = await newBoard(h, "閱讀循環圖", "loops");
  await putElements(h, loops, [{ id: "embedLoop01", kind: "node", text: "閱讀量", data: { type: "loop", order: "a1" } } as never]);
  const diagrams = await article(h, "兩種圖", [embedOf(mind), embedOf(loops)].join("\n\n"));
  const kinds: [string, string, string, string][] = [
    ["mindmap", "閱讀心智圖", "心智圖", ".mind-node"], ["loops", "閱讀循環圖", "系統循環圖", ".loop-var"],
  ];
  for (const [kind, name, kindName, node] of kinds) {
    const page = await h.newPage({ loggedIn: true });
    const got: string[] = [];
    page.on("request", (r) => got.push(r.url()));
    await page.goto(`${h.baseUrl}/read/${diagrams.id}`);
    const it = page.locator(".board-embed-card", { has: page.locator(".board-embed-name", { hasText: name }) });
    await visible(it.locator(".board-embed-kind", { hasText: kindName }));
    await it.getByRole("button", { name: "展開", exact: true }).click();
    const f = await frameOf(page, name);
    await visible(f.locator(".canvas-page.visitor"));
    await visible(f.locator(node).first());
    await page.waitForTimeout(300);
    const others = got.filter((u) => anyBoardCode(u) && !KIND_CODE[kind]!.test(new URL(u).pathname));
    equal(others, [], `a ${kind} embedded downloads no other board's code`);
    equal(got.some((u) => KIND_CODE[kind]!.test(new URL(u).pathname)), true, `a ${kind} embedded downloads its own code`);
    await page.close();
  }

  // 4. the board's 被提到 lists the article
  const by = (await json(h, `/api/spaces/${free}/mentioned-by`)) as { id: string }[];
  equal(by.some((m) => m.id === note.id), true, "the board's 被提到 lists the article");

  // 5. renamed, the article shows the new name; deleted, 已刪除的白板 and nothing to open
  await h.api(`/api/spaces/${free}`, { method: "PATCH", body: JSON.stringify({ name: "讀書白板・第二版" }) });
  await owner.goto(`${h.baseUrl}/read/${note.id}`);
  await visible(embed.locator(".board-embed-name", { hasText: "讀書白板・第二版" }));
  await h.api(`/api/spaces/${free}`, { method: "DELETE" });
  await owner.reload();
  await visible(owner.locator(".board-embed-missing", { hasText: "已刪除的白板" }));
  equal(await owner.locator(".board-embed-missing").getByRole("button").count(), 0, "a deleted board has nothing to open");

  // 6. on a phone, the card fits the screen, expands, and pans
  const phoneBoard = await createSpace(h, "手機白板");
  await putElements(h, phoneBoard, [card("sticky", "手機上的便利貼", { x: 0, y: 0 })]);
  await setBody(h, note.id, `第一段\n\n${embedOf(phoneBoard)}`);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${note.id}`);
  const small = phone.locator(".board-embed-card");
  await visible(small.locator(".board-embed-name", { hasText: "手機白板" }));
  const width = await phone.evaluate(() => document.documentElement.clientWidth);
  const box = (await small.boundingBox())!;
  equal(box.x >= 0 && box.x + box.width <= width, true, "the card fits the phone's screen");
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "nothing scrolls sideways");
  await small.getByRole("button", { name: "展開", exact: true }).click();
  const pf = await frameOf(phone, "手機白板");
  await visible(pf.locator(".card", { hasText: "手機上的便利貼" }));
  const frameBox = (await phone.locator(".board-embed-frame").boundingBox())!;
  equal(frameBox.width <= width, true, "the board fits the phone's screen");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-board-phone.png` });
}
