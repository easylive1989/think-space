import type { Locator, Page } from "playwright-core";
import { mindNodesOf, mindOutline, mindTree } from "@think/shared";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { applyProposal, boardProposalCases, lastMessage, say, stepSaid } from "../board-proposals";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { getElements, keepAiKeys, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * AI on a mind map (docs/superpowers/specs/2026-11-26-mindmap-ai-connector-design.md), from 問 AI's one dialog
 * (2026-12-16-one-ai-entry-design.md): a message the (fake) agent answers by adding a branch, changing, moving, colouring and deleting nodes on the
 * server, the map showing them by itself (no "changed elsewhere" notice) with the new ones selected, what is selected
 * going along, 復原這次 putting back only what nobody changed since, a toast when the dialog is shut, a write refused
 * when the owner changed the node after the agent read it, and a phone (no AI for a visitor: privacy). What the agent
 * does is a proposal first (2026-12-02-ai-proposals-design.md, Task 3): written when the owner presses 套用.
 */

const script = (...tools: unknown[]) => `整理一下 工具：${JSON.stringify(tools)}`;
const panel = (page: Page) => aiDialog(page).dialog;
/** wholly inside the window (the dialog shut) */
const inView = async (page: Page, at: Locator) => {
  const b = (await at.boundingBox())!;
  const v = page.viewportSize()!;
  return b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height;
};

type Drawn = { id: string; text: string; cls: string };
const drawn = (page: Page): Promise<Drawn[]> => page.locator(".mind-node").evaluateAll((els) => els.map((el) => ({
  id: (el as HTMLElement).dataset.id!,
  text: (el.querySelector(".mind-words") as HTMLElement | null)?.innerText ?? "",
  cls: el.className,
})));
const texts = async (page: Page) => (await drawn(page)).map((n) => n.text).sort();
async function nodeAt(page: Page, text: string): Promise<Locator> {
  const end = Date.now() + 10_000;
  for (;;) {
    const n = (await drawn(page)).find((d) => d.text === text);
    if (n) return page.locator(`.mind-node[data-id="${n.id}"]`);
    if (Date.now() > end) throw new Error(`no node 「${text}」 among ${JSON.stringify(await texts(page))}`);
    await page.waitForTimeout(100);
  }
}
const selectedTexts = async (page: Page) =>
  (await drawn(page)).filter((n) => n.cls.split(" ").includes("selected")).map((n) => n.text).sort();
const typing = (page: Page) => page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"), null, { timeout: 10_000 });
/** F2 on the node, these words after its own, Enter */
async function append(page: Page, text: string, more: string) {
  await (await nodeAt(page, text)).click();
  await page.keyboard.press("F2");
  await typing(page);
  await page.keyboard.type(more);
  await page.keyboard.press("Enter");
}

const nodesOf = async (h: Harness, id: string) => mindNodesOf(await getElements(h, id));
async function outline(h: Harness, id: string): Promise<string> {
  const tree = mindTree(await nodesOf(h, id));
  return tree ? mindOutline(tree) : "";
}
const node = async (h: Harness, id: string, text: string) => {
  const n = (await nodesOf(h, id)).find((x) => x.text === text);
  if (!n) throw new Error(`no node 「${text}」 on the server`);
  return n;
};
async function newMap(h: Harness, name: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind: "mindmap" }) });
  if (res.status !== 201) throw new Error(`making a mind map: ${res.status}`);
  const { id } = await res.json();
  return id;
}
async function seed(h: Harness, id: string, children: string[]) {
  const centre = (await nodesOf(h, id)).find((n) => n.data.parent === null)!;
  if (children.length) await putElements(h, id, children.map((text, i) => ({
    id: `seed${i}${Math.random().toString(36).slice(2, 8)}`, kind: "node" as const, text,
    data: { type: "mind" as const, parent: centre.id, order: `a${i}` },
  })));
  return centre.id;
}
async function openMap(page: Page, h: Harness, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator(".mind-node.centre"));
}
const changedElsewhere = (page: Page) => page.locator(".mind-notice", { hasText: "在別的地方改過" });
/** the colour a CSS colour value is drawn as */
const drawnColour = (page: Page, value: string) => page.evaluate((v) => {
  const el = document.createElement("span");
  el.style.color = v;
  document.body.append(el);
  const c = getComputedStyle(el).color;
  el.remove();
  return c;
}, value);

export async function run(h: Harness) {
  const M = await newMap(h, "讀書計畫");
  const centre = await seed(h, M, ["第一章", "第二章", "第三章"]);
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });

  // 1. the ✨ opens 問 AI on this map (its toolbar has no AI of its own); a node selected goes along with the message,
  //    which adds a branch three levels deep under it: on the map by itself, the new nodes selected, the server holding them
  await openMap(page, h, M);
  equal(await page.getByRole("button", { name: "AI 生成" }).count(), 0, "no AI button of the map's own");
  await (await nodeAt(page, "第一章")).click();
  await aiDialog(page).open();
  await visible(panel(page).getByRole("heading", { name: "問或請 AI 改這裡" }));
  await visible(panel(page).getByText("會一起送出選取的 1 個節點。"));
  await say(page, script(
    { name: "read_mindmap", input: {} },
    { name: "add_nodes", input: { parent: "$1.selected.0", nodes: [{ text: "重點", children: [{ text: "概念甲", children: [{ text: "例子" }] }] }] } },
  ));
  await stepSaid((await lastMessage(page)), "✓ 讀了心智圖");
  await stepSaid((await lastMessage(page)), "✓ 提議加 3 個節點");
  equal((await nodesOf(h, M)).some((n) => n.text === "例子"), false, "proposed, not written");
  await applyProposal(page);
  await nodeAt(page, "例子");
  await eventually(() => outline(h, M),
    "- 讀書計畫\n  - 第一章\n    - 重點\n      - 概念甲\n        - 例子\n  - 第二章\n  - 第三章\n", "the branch is on the server");
  await eventually(() => selectedTexts(page), ["例子", "概念甲", "重點"], "the new nodes are selected");
  await visible(panel(page).getByText("會一起送出選取的 3 個節點。"));
  // in view once the dialog is shut
  await aiDialog(page).close();
  await eventually(async () => inView(page, await nodeAt(page, "例子")), true, "the new branch in view");

  // 2. what was selected went along: the model was told
  const first = (await node(h, M, "第一章")).id;
  const asked = JSON.stringify(h.claude.requests.find((r) => JSON.stringify(r.messages).includes("整理一下"))?.messages.at(-1));
  equal(asked.includes("<selected>") && asked.includes(first), true, "the selected node went along");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-mindmap.png` });

  // 3. words changed, a branch moved, a main branch coloured, one deleted: all of it on the map
  const second = await node(h, M, "第二章");
  const point = await node(h, M, "重點");
  const firstNode = await node(h, M, "第一章");
  const third = await node(h, M, "第三章");
  await say(page, script(
    { name: "read_mindmap", input: {} },
    { name: "update_nodes", input: { changes: [
      { id: second.id, version: second.version, text: "第二章：方法" },
      { id: point.id, version: point.version, parent: second.id },
      { id: firstNode.id, version: firstNode.version, color: "green" },
    ] } },
    { name: "delete_nodes", input: { ids: [third.id] } },
  ));
  await stepSaid((await lastMessage(page)), "✓ 提議改 3 個節點");
  await stepSaid((await lastMessage(page)), "✓ 提議刪 1 個節點");
  await applyProposal(page);
  const changed = "- 讀書計畫\n  - 第一章\n  - 第二章：方法\n    - 重點\n      - 概念甲\n        - 例子\n";
  await eventually(() => outline(h, M), changed, "changed on the server");
  equal((await node(h, M, "第一章")).data.color, "green", "the main branch coloured");
  await eventually(() => texts(page), ["例子", "概念甲", "第一章", "第二章：方法", "讀書計畫", "重點"], "the map shows it");
  const green = await drawnColour(page, "var(--folder-green)");
  await eventually(() => page.locator(`.mind-node[data-id="${first}"]`).evaluate((el) => getComputedStyle(el).borderTopColor), green,
    "the branch drawn green");
  await page.waitForTimeout(11_000); // past the map's revision check
  equal(await changedElsewhere(page).count(), 0, "AI 生成's writes are not someone else's change");

  // 4. 復原這次 puts back only what nobody changed since: the owner's own change to 第二章：方法 stays
  await aiDialog(page).close();
  await append(page, "第二章：方法", "（我的）");
  await eventually(async () => (await nodesOf(h, M)).some((n) => n.text === "第二章：方法（我的）"), true, "the owner's change saved");
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await visible((await lastMessage(page)).getByText("已復原"));
  const undone = "- 讀書計畫\n  - 第一章\n    - 重點\n      - 概念甲\n        - 例子\n  - 第二章：方法（我的）\n  - 第三章\n";
  await eventually(() => outline(h, M), undone, "put back on the server, but for the owner's change");
  equal((await node(h, M, "第一章")).data.color, undefined, "the colour taken off");
  await eventually(() => texts(page), ["例子", "概念甲", "第一章", "第三章", "第二章：方法（我的）", "讀書計畫", "重點"], "the map shows it put back");

  // 5. with the dialog shut, a message from another tab: a toast says what it did, and its 復原 takes it back
  await aiDialog(page).close();
  const other = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, other, { claude: FAKE_CLAUDE_KEY });
  await openMap(other, h, M);
  await say(other, script({ name: "add_nodes", input: { parent: centre, nodes: [{ text: "別的分頁加的" }] } }));
  await stepSaid((await lastMessage(other)), "✓ 提議加 1 個節點");
  await applyProposal(other);
  // (this tab sees the map move on at its next check, every 10 seconds, and finds the message that did it)
  await page.locator(".mind-node", { hasText: "別的分頁加的" }).waitFor({ timeout: 30_000 });
  const toast = page.locator(".ai-toast");
  await visible(toast.getByText("AI 加了 1 個節點"));
  equal(await changedElsewhere(page).count(), 0, "no changed elsewhere notice");
  await toast.getByRole("button", { name: "復原" }).click();
  await gone(page.locator(".mind-node", { hasText: "別的分頁加的" }));
  await eventually(async () => (await nodesOf(h, M)).some((n) => n.text === "別的分頁加的"), false, "undone on the server");
  await other.close();

  // 6. the agent read the map, then the owner changed the same node here: its write is refused, whole, and the owner's
  //    change stays
  const now = await node(h, M, "第三章");
  await aiDialog(page).say(`${script(
    { name: "read_mindmap", input: {} },
    { name: "update_nodes", input: { changes: [{ id: now.id, version: now.version, text: "AI 想改的" }, { id: firstNode.id, version: "$1.root.children.0.version", text: "AI 也想改" }] } },
  )}\n等一下`);
  await stepSaid((await lastMessage(page)), "✓ 讀了心智圖");
  await aiDialog(page).close();
  await append(page, "第三章", "（我先改）");
  await eventually(async () => (await nodesOf(h, M)).some((n) => n.text === "第三章（我先改）"), true, "the owner's change saved");
  await stepSaid(await lastMessage(page), "✗ 心智圖被改過，重讀", 20_000);
  equal((await nodesOf(h, M)).some((n) => n.text === "AI 也想改" || n.text === "AI 想改的"), false, "nothing of it written");
  equal((await texts(page)).includes("第三章（我先改）"), true, "the owner's change on the map");

  // 7. a phone: the same ✨ (the board's menu has no AI of its own)
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  const P = await newMap(h, "手機的圖");
  const phoneCentre = await seed(h, P, []);
  await openMap(phone, h, P);
  equal(await phone.getByRole("button", { name: "AI 生成" }).count(), 0, "no AI button in a phone's bar");
  await phone.locator(".space-menu-button").tap();
  await visible(phone.getByRole("menuitem").first());
  equal(await phone.getByRole("menuitem", { name: "AI 生成" }).count(), 0, "no AI in the board's menu");
  await phone.keyboard.press("Escape");
  await say(phone, script({ name: "add_nodes", input: { parent: phoneCentre, nodes: [{ text: "手機上加的" }] } }));
  await applyProposal(phone, true);
  await phone.locator(".mind-node", { hasText: "手機上加的" }).waitFor();
  await aiDialog(phone).close();
  await eventually(() => inView(phone, phone.locator(".mind-node", { hasText: "手機上加的" })), true, "the new node in view");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/agent-mindmap-phone.png` });

  // 8. the cases every board's proposal goes through (listed, rejected, gone on with, waiting with the dialog shut,
  //    applied and undone, outrun by the owner): all of them here, the code the boards share; the other diagrams run
  //    only what they draw and write their own way
  const B = await newMap(h, "提議的圖");
  const root = await seed(h, B, ["原本的節點"]);
  await boardProposalCases(h, {
    id: B, page,
    open: (p) => openMap(p, h, B),
    openAi: (p) => aiDialog(p).open(),
    add: (words) => script({ name: "add_nodes", input: { parent: root, nodes: [{ text: words }] } }),
    addPlaces: 1,
    change: (target, words) => script({ name: "update_nodes", input: { changes: [{ id: target.id, version: target.version, text: words }] } }),
    target: (elements) => elements.find((e) => e.id !== root)!,
    reworded: (target, words) => ({ id: target.id, kind: target.kind, text: words, data: target.data }),
    shown: (p, words) => p.locator(".mind-node", { hasText: words }),
    trio: (_target, a, b) => script({ name: "add_nodes", input: { parent: root, nodes: [{ text: a, children: [{ text: `${a}的子節點` }] }, { text: b }] } }),
    more: "all",
  });

  equal(errors, [], "no page errors");
}
