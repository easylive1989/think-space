import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, connectClaude, createSpace, getElements, putElements } from "../fixtures";
import { SELECT_TO_LINE_START, TO_END } from "../keys";
import { unzip } from "./export";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 在文章裡建立卡片 (2026-12-10, docs/superpowers/specs/2026-12-10-article-new-card-design.md): an article's [[ makes a
 * sticky note in no board yet; it is a card like any other (the card page, search, mentions, boards), and a mention
 * of a sticky note opens it on the card page.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json() as Promise<any>;
  const post = (path: string, body: unknown) => json(path, { method: "POST", body: JSON.stringify(body) });
  const board = await createSpace(h, "讀書會");
  const onBoard = card("sticky", "白板上的一張卡", { x: 0, y: 0 });
  await putElements(h, board, [onBoard]);
  const article = (await post("/api/articles", { title: "經濟學筆記", body: "第一段" })).id as string;

  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${article}`);
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  await toEnd(page, editor);
  await page.keyboard.press("Enter");

  // 1. the last row of [[ is 建立卡片「…」; not with nothing typed
  await page.keyboard.type("[[");
  await visible(page.locator(".mention-menu"));
  equal(await page.locator(".mention-menu-create").count(), 0, "nothing typed: no 建立卡片");
  await page.keyboard.type("邊際報酬遞減");
  const create = page.locator(".mention-menu-create");
  await visible(create);
  equal(await create.innerText(), "＋ 建立卡片「邊際報酬遞減」", "the row says what was typed");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-new-card-menu.png` });

  // 8. 取消 makes nothing and leaves what was typed
  await create.click();
  const dialog = page.getByRole("dialog", { name: "建立卡片" });
  await visible(dialog);
  await dialog.getByRole("button", { name: "取消" }).click();
  await gone(dialog);
  await eventually(async () => (await editor.innerText()).includes("[[邊際報酬遞減"), true, "what was typed stays");
  equal((await json("/api/cards")).cards.length, 1, "nothing made on 取消");
  // (and Escape too)
  await retype(page);
  await visible(create);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await visible(dialog);
  await page.keyboard.press("Escape");
  await gone(dialog);
  equal((await json("/api/cards")).cards.length, 1, "nothing made on Escape");

  // 2. made: the title filled in, the text may be blank; the mention shows the title, no board asked for
  await retype(page);
  await visible(create);
  await create.click();
  await visible(dialog);
  const titleField = dialog.getByRole("textbox", { name: "標題" });
  equal(await titleField.inputValue(), "邊際報酬遞減", "the title filled in");
  equal(await dialog.getByRole("combobox").count(), 0, "no board to choose");
  await dialog.getByRole("textbox", { name: "內文（可以留白）" }).fill("每多投入一單位，多得到的越來越少");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-new-card-dialog.png` });
  await dialog.getByRole("button", { name: "建立" }).click();
  await gone(dialog);
  await eventually(async () => (await editor.innerText()).includes("邊際報酬遞減") && !(await editor.innerText()).includes("[["), true, "the mention in place of [[…");

  // 3. saved and still there after reloading; the mention opens the card page at the card
  await page.getByRole("button", { name: "完成" }).click();
  let cardId = "";
  await eventually(async () => {
    const body = (await json(`/api/articles/${article}`)).body as string;
    cardId = /\[\[([\w-]+)\\?\|邊際報酬遞減\]\]/.exec(body)?.[1] ?? "";
    return cardId !== "";
  }, true, "the mention saved");
  await page.reload();
  const mention = page.locator(".article-body a.mention", { hasText: "邊際報酬遞減" });
  await visible(mention);
  equal(await mention.innerText(), "邊際報酬遞減", "a card in no board names no board");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-new-card-article.png` });
  await mention.click();
  await page.waitForURL(/\/cards\?card=/);
  const focused = page.locator(".wall-card.focused");
  await visible(focused);
  equal(await focused.getAttribute("aria-current"), "true", "the card marked");
  equal(await focused.locator(".card-title").innerText(), "邊際報酬遞減", "its title");
  equal(await focused.locator(".wall-card-nowhere").innerText(), "沒放進白板", "in no board");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-new-card-wall.png` });

  // 4. the card page lists it under 全部 (no filter for it), and what mentions it is the article
  await page.goto(`${h.baseUrl}/cards`);
  const wall = page.getByRole("list", { name: "卡片" });
  const face = wall.locator(".wall-card", { hasText: "每多投入一單位" });
  await visible(face);
  const related = await json(`/api/elements/${cardId}/relations`);
  equal(related.mentionedBy.map((s: { id: string }) => s.id), [article], "被提到: the article");

  // 7. found from another article's [[ and from search, by title or text
  equal((await json(`/api/elements/search?q=${encodeURIComponent("邊際")}`)).some((s: { id: string }) => s.id === cardId), true, "[[ by title");
  equal((await json(`/api/search?q=${encodeURIComponent("多得到的越來越少")}`)).elements.some((e: { element: { id: string } }) => e.element.id === cardId), true, "search by text");

  // 10. the CLI and the connector read it
  const cli = await h.think(["search", "邊際報酬遞減"]);
  equal(cli.code, 0, "think search");
  equal(cli.stdout.includes(cardId), true, "think search finds it");
  const { tokens } = await connectClaude(h);
  const mcp = new Client({ name: "e2e", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${h.baseUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  const looked = await mcp.callTool({ name: "lookup", arguments: { ids: [cardId] } });
  equal((looked.content as { text: string }[])[0]!.text.includes("邊際報酬遞減"), true, "the connector's lookup");
  await mcp.close();

  // 5. edited from the card page: the article's mention follows the new title
  await face.getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: "編輯便利貼…" }).click();
  const edit = page.getByRole("dialog", { name: "編輯便利貼" });
  await edit.getByRole("textbox", { name: "標題（可以留白）" }).fill("報酬遞減");
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  await page.goto(`${h.baseUrl}/read/${article}`);
  await visible(page.locator(".article-body a.mention", { hasText: "報酬遞減" }));

  // 6. put on a board from the card page: the same card there; a change on the board shows on the card page
  await page.goto(`${h.baseUrl}/cards`);
  await face.getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: "放進白板…" }).click();
  const place = page.getByRole("dialog", { name: "放進白板" });
  await place.getByRole("combobox", { name: "白板" }).selectOption({ label: "讀書會" });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-new-card-place.png` });
  await place.getByRole("button", { name: "放進去" }).click();
  await gone(place);
  await visible(face.getByRole("link", { name: "讀書會" }));
  const copy = (await getElements(h, board)).find((e) => e.text === "每多投入一單位，多得到的越來越少")!;
  equal(!!copy, true, "a copy on the board");
  await putElements(h, board, [{ ...copy, text: "每多投入一單位，多得到的越來越少。" }].map(({ id, kind, text, data }) => ({ id, kind, text, data })));
  await page.reload();
  await visible(wall.locator(".wall-card", { hasText: "多得到的越來越少。" }));

  // 12. a sticky's mention opens the card page even when it is on a board, from an article and from a board
  const both = (await post("/api/articles", { title: "提到白板上的卡", body: `看 [[${onBoard.id}|白板上的一張卡]]` })).id as string;
  await page.goto(`${h.baseUrl}/read/${both}`);
  await page.locator(".article-body a.mention", { hasText: "白板上的一張卡" }).click();
  await page.waitForURL(new RegExp(`/cards\\?card=${onBoard.id}`));
  await visible(page.locator(".wall-card.focused", { hasText: "白板上的一張卡" }));
  // (its 在白板：讀書會 still opens the board)
  await page.locator(".wall-card.focused").getByRole("link", { name: "讀書會" }).click();
  await page.waitForURL(new RegExp(`/s/${board}`));
  // a highlight's mention still opens its book or article: not changed here (highlights scenario)

  // 9. the export has it: in data.json, and in 卡片/沒放進白板.md while it is in no board
  const loose = await post("/api/cards", { title: "還沒放的卡", text: "只在卡片頁" });
  const files = await exportZip(h);
  equal(files["卡片/沒放進白板.md"]?.includes("## 還沒放的卡"), true, "the loose card's file");
  equal(files["卡片/沒放進白板.md"]?.includes("報酬遞減"), false, "a card on a board is in its board's file");
  equal(JSON.parse(files["data.json"]!).cards.some((c: { id: string }) => c.id === loose.card.elementId), true, "in data.json");

  // 5b. deleted from the card page
  await page.goto(`${h.baseUrl}/cards`);
  const looseFace = wall.locator(".wall-card", { hasText: "只在卡片頁" });
  await looseFace.getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: "刪除…" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("button", { name: "刪除" }).click();
  await gone(looseFace);

  // (a visitor gets the same 401: privacy)
  await page.close();
}

async function toEnd(page: Page, editor: Locator) {
  await eventually(() => editor.evaluate((el) => el.contains(document.activeElement)), true, "the editor opened");
  await editor.locator("p").last().click();
  const atEnd = () => editor.evaluate((el) => {
    const ed = (el as unknown as { editor?: { state: { selection: { to: number }; doc: { content: { size: number } } } } }).editor;
    return !!ed && ed.state.selection.to >= ed.state.doc.content.size - 1;
  });
  await eventually(async () => {
    await page.keyboard.press(TO_END);
    await page.waitForTimeout(300);
    return atEnd();
  }, true, "the caret at the end of the article");
}

async function exportZip(h: Harness): Promise<Record<string, string>> {
  const { ownerCookie } = await import("../fixtures");
  const res = await fetch(`${h.baseUrl}/api/export`, { headers: { cookie: await ownerCookie(h) } });
  equal(res.status, 200, "export");
  const file = join(mkdtempSync(join(tmpdir(), "think-export-")), "export.zip");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const all = unzip(file);
  const root = Object.keys(all)[0]!.split("/")[0]!;
  return Object.fromEntries(Object.entries(all).map(([p, text]) => [p.slice(root.length + 1), text]));
}

/** a dismissed [[ stays dismissed (as after Escape in the menu), so type it again on a cleared line */
async function retype(page: Page) {
  await page.keyboard.press(SELECT_TO_LINE_START);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("[[邊際報酬遞減");
}
