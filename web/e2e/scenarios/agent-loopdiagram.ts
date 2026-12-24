import type { Locator, Page } from "playwright-core";
import { buildLoopLink, buildLoopNode, loopDiagramOf, loopItemsOf, loopsOf, orderBetween } from "@think/shared";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { applyProposal, boardProposalCases, lastMessage, say, stepSaid } from "../board-proposals";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { getElements, keepAiKeys, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * AI on a causal loop diagram (docs/superpowers/specs/2026-11-26-loop-diagram-ai-connector-design.md), from 問 AI's
 * one dialog (2026-12-16-one-ai-entry-design.md): variables and links the (fake) agent adds one by one (a reinforcing
 * and a balancing loop drawn by themselves), then Mermaid joined to the variables already there, then a variable's
 * words and colour, a link's sign and delay and a loop's name, a variable deleted with its links and put back, the
 * diagram showing all of it by itself with what it added selected and in view, and what is selected going along.
 * (A toast with the dialog shut, AI's writes not being someone else's change, a write refused after the agent read and
 * a phone are the same code on every diagram: agent-mindmap; a visitor's landing: privacy.)
 */

const script = (...tools: unknown[]) => `畫一下 工具：${JSON.stringify(tools)}`;
const panel = (page: Page) => aiDialog(page).dialog;

type Drawn = { id: string; text: string; cls: string };
const drawn = (page: Page): Promise<Drawn[]> => page.locator(".loop-var").evaluateAll((els) => els.map((el) => ({
  id: (el as HTMLElement).dataset.node!,
  text: ((el.querySelector(".loop-words") as HTMLElement | null)?.innerText ?? "").replace(/​/g, ""),
  cls: el.className,
})));
const sorted = (xs: string[]) => [...xs].sort();
const texts = async (page: Page) => sorted((await drawn(page)).map((n) => n.text));
async function varAt(page: Page, text: string): Promise<Locator> {
  const end = Date.now() + 10_000;
  for (;;) {
    const n = (await drawn(page)).find((d) => d.text === text);
    if (n) return page.locator(`.loop-var[data-node="${n.id}"]`);
    if (Date.now() > end) throw new Error(`no variable 「${text}」 among ${JSON.stringify(await texts(page))}`);
    await page.waitForTimeout(100);
  }
}
const selectedTexts = async (page: Page) => sorted((await drawn(page)).filter((n) => n.cls.split(" ").includes("selected")).map((n) => n.text));
const marks = (page: Page) => page.locator(".loop-mark").evaluateAll((els) => els.map((el) => (el as SVGElement).dataset.label!).sort());
const mark = (page: Page, label: string) => page.locator(`.loop-mark[data-label="${label}"]`);
const tools = (page: Page) => page.getByRole("toolbar", { name: "系統循環圖的工具" });
const list = (page: Page) => page.getByRole("dialog", { name: "迴路" });

const diagramOf = async (h: Harness, id: string) => loopDiagramOf(loopItemsOf(await getElements(h, id)));
const words = (s: string) => s.replace(/​/g, "");
/** the diagram as the server has it: each link as 「from +→ to」, 延遲 after */
async function linksOf(h: Harness, id: string): Promise<string[]> {
  const d = await diagramOf(h, id);
  const name = (v: string) => words(d.byId.get(v)?.text ?? "?");
  return sorted(d.links.map((l) => `${name(l.data.from)} ${l.data.sign}→ ${name(l.data.to)}${l.data.delay ? " 延遲" : ""}`));
}
const textsOn = async (h: Harness, id: string) => sorted((await diagramOf(h, id)).nodes.map((n) => words(n.text)));
const variable = async (h: Harness, id: string, text: string) => {
  const n = (await diagramOf(h, id)).nodes.find((x) => words(x.text) === text);
  if (!n) throw new Error(`no variable 「${text}」 on the server`);
  return n;
};
const link = async (h: Harness, id: string, from: string, to: string) => {
  const d = await diagramOf(h, id);
  const name = (v: string) => words(d.byId.get(v)?.text ?? "?");
  const l = d.links.find((x) => name(x.data.from) === from && name(x.data.to) === to);
  if (!l) throw new Error(`no link 「${from} → ${to}」 on the server`);
  return l;
};
/** the loops as the server's diagram finds them: 「R1 閱讀量 想法 寫作」 */
const loopsOn = async (h: Harness, id: string) => {
  const d = await diagramOf(h, id);
  return loopsOf(d).loops.map((l) => `${l.label} ${l.nodes.map((n) => words(d.byId.get(n)!.text)).join(" ")}`);
};

async function newDiagram(h: Harness, name: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind: "loops" }) });
  if (res.status !== 201) throw new Error(`making a loop diagram: ${res.status}`);
  const { id } = await res.json();
  return id;
}
let lastOrder: string | null = null;
const order = () => (lastOrder = orderBetween(lastOrder, null));
/** variables made through the API, each linked + to the next: their ids */
async function seedChain(h: Harness, spaceId: string, list: string[]): Promise<string[]> {
  const nodes = list.map((text) => buildLoopNode({ id: `seed${Math.random().toString(36).slice(2, 10)}`, text, order: order() }));
  const links = nodes.slice(1).map((n, i) => buildLoopLink({ from: nodes[i]!.id, to: n.id, order: order() }));
  await putElements(h, spaceId, [...nodes, ...links]);
  return nodes.map((n) => n.id);
}
async function openDiagram(page: Page, h: Harness, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator('.loop-layer:not([style*="visibility"]) .loop-var'));
}

export async function run(h: Harness) {
  const L = await newDiagram(h, "讀書的迴路");
  const [reading, ideas] = await seedChain(h, L, ["閱讀量", "想法"]) as [string, string];
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });

  // 1. the ✨ opens 問 AI on this diagram (its toolbar has no AI of its own); a variable selected goes along with the
  //    message, which adds two variables and four links one by one: a reinforcing loop through what was there and a
  //    balancing one, drawn by themselves, the new variables selected, in view
  await openDiagram(page, h, L);
  equal(await tools(page).getByRole("button", { name: "AI 生成" }).count(), 0, "no AI button of the diagram's own");
  await (await varAt(page, "閱讀量")).locator(".loop-words").click();
  await aiDialog(page).open();
  await visible(panel(page).getByRole("heading", { name: "問或請 AI 改這裡" }));
  await visible(panel(page).getByText("會一起送出選取的 1 個變數或連線。"));
  await say(page, script(
    { name: "read_loopdiagram", input: {} },
    { name: "add_to_loopdiagram", input: {
      variables: [{ text: "寫作", ref: "w" }, { text: "疲勞", ref: "f" }],
      links: [{ from: ideas, to: "w" }, { from: "w", to: reading }, { from: "w", to: "f" }, { from: "f", to: "w", sign: "-" }],
    } },
  ));
  await stepSaid((await lastMessage(page)), "✓ 讀了系統循環圖");
  await stepSaid((await lastMessage(page)), "✓ 提議加 2 個變數、4 條連線");
  await applyProposal(page);
  await eventually(() => linksOf(h, L), sorted(["閱讀量 +→ 想法", "想法 +→ 寫作", "寫作 +→ 閱讀量", "寫作 +→ 疲勞", "疲勞 -→ 寫作"]),
    "the variables and links are on the server");
  await varAt(page, "疲勞");
  await eventually(() => marks(page), ["B1", "R1"], "a balancing and a reinforcing loop drawn");
  await eventually(() => selectedTexts(page), sorted(["寫作", "疲勞"]), "the new variables are selected");
  await visible(panel(page).getByText("會一起送出選取的 2 個變數或連線。"));
  await aiDialog(page).close();
  const v = page.viewportSize()!;
  await eventually(async () => {
    for (const text of ["寫作", "疲勞"]) {
      const b = (await (await varAt(page, text)).boundingBox())!;
      if (b.x < 0 || b.y < 0 || b.x + b.width > v.width || b.y + b.height > v.height) return false;
    }
    return true;
  }, true, "the new variables in view");

  // 2. what was selected went along: the model was told
  const asked = JSON.stringify(h.claude.requests.find((r) => JSON.stringify(r.messages).includes("畫一下"))?.messages.at(-1));
  equal(asked.includes("<selected>") && asked.includes(reading), true, "the selected variable went along");

  // 3. Mermaid: the words of a variable already there are that one, not a second; a new loop through a new variable
  await say(page, script({ name: "add_to_loopdiagram", input: {
    mermaid: 'flowchart LR\n  A[寫作] -->|"+"| B[讀者]\n  B -->|"+ 延遲"| C[閱讀量]',
  } }));
  await stepSaid((await lastMessage(page)), "✓ 提議加 1 個變數、2 條連線");
  await applyProposal(page);
  await eventually(() => textsOn(h, L), sorted(["閱讀量", "想法", "寫作", "疲勞", "讀者"]), "寫作 and 閱讀量 joined, not made twice");
  equal((await linksOf(h, L)).filter((l) => l.includes("讀者")), sorted(["寫作 +→ 讀者", "讀者 +→ 閱讀量 延遲"]), "the Mermaid links");
  await eventually(() => marks(page), ["B1", "R1", "R2"], "a second reinforcing loop");
  await eventually(() => selectedTexts(page), ["讀者"], "the new variable selected");
  equal(await page.locator(`.loop-links g[data-link="${(await link(h, L, "讀者", "閱讀量")).id}"] .loop-delay`).count(), 1, "the delay drawn");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-loopdiagram.png` });

  // 4. a variable's words and colour, a link delayed, a link's sign (the long loop turns balancing) and the reinforcing
  //    loop named by its links: on the diagram and in 迴路, none of it someone else's change
  const tired = await variable(h, L, "疲勞");
  const toTired = await link(h, L, "寫作", "疲勞");
  const back = await link(h, L, "讀者", "閱讀量");
  const engine = [await link(h, L, "閱讀量", "想法"), await link(h, L, "想法", "寫作"), await link(h, L, "寫作", "閱讀量")].map((l) => l.id);
  const chart = (await diagramOf(h, L)).chart!;
  await say(page, script(
    { name: "read_loopdiagram", input: {} },
    { name: "update_loopdiagram", input: { changes: [
      { id: tired.id, version: tired.version, text: "疲勞程度", color: "pink" },
      { id: toTired.id, version: toTired.version, delay: true },
      { id: back.id, version: back.version, sign: "-" },
      { id: chart.id, version: chart.version, loops: [{ links: engine, name: "成長引擎" }] },
    ] } },
  ));
  await stepSaid((await lastMessage(page)), "✓ 提議改 1 個變數、2 條連線、迴路的名稱");
  await applyProposal(page);
  await eventually(() => linksOf(h, L), sorted([
    "閱讀量 +→ 想法", "想法 +→ 寫作", "寫作 +→ 閱讀量", "寫作 +→ 疲勞程度 延遲", "疲勞程度 -→ 寫作", "寫作 +→ 讀者", "讀者 -→ 閱讀量 延遲",
  ]), "changed on the server");
  equal((await variable(h, L, "疲勞程度")).data.color, "pink", "its colour");
  await eventually(() => marks(page), ["B1", "B2", "R1"], "the long loop is balancing now");
  await visible(mark(page, "R1").locator(".loop-mark-name", { hasText: "成長引擎" }));
  equal((await (await varAt(page, "疲勞程度")).getAttribute("class"))!.split(" ").includes("colored"), true, "its colour drawn");
  // the loop named in 迴路
  await aiDialog(page).close();
  await tools(page).getByRole("button", { name: /^迴路/ }).click();
  await visible(list(page).locator(".loop-row-name", { hasText: "成長引擎" }));
  await tools(page).getByRole("button", { name: /^迴路/ }).click();
  await gone(list(page));

  // 5. a variable deleted with its links; 復原這次 puts them back
  await say(page, script({ name: "read_loopdiagram", input: {} }, { name: "delete_from_loopdiagram", input: { ids: [tired.id] } }));
  await stepSaid((await lastMessage(page)), "✓ 提議刪 1 個變數、2 條連線");
  await applyProposal(page);
  await eventually(() => texts(page), sorted(["閱讀量", "想法", "寫作", "讀者"]), "gone from the diagram");
  await eventually(() => marks(page), ["B1", "R1"], "its loop gone");
  await (await lastMessage(page)).getByRole("button", { name: "復原這次" }).click();
  await visible((await lastMessage(page)).getByText("已復原"));
  await eventually(() => textsOn(h, L), sorted(["閱讀量", "想法", "寫作", "疲勞程度", "讀者"]), "put back on the server");
  await eventually(async () => (await linksOf(h, L)).filter((l) => l.includes("疲勞程度")), sorted(["寫作 +→ 疲勞程度 延遲", "疲勞程度 -→ 寫作"]),
    "its links put back");
  await eventually(() => marks(page), ["B1", "B2", "R1"], "its loop drawn again");
  equal((await loopsOn(h, L)).some((l) => l.startsWith("B1 ") && l.includes("疲勞程度")), true, "the loop found again");

  // the cases of a proposal this kind of board draws and writes its own way (listed, applied and undone; the rest, the
  // same on every board, in agent-mindmap)
  const B = await newDiagram(h, "提議的循環");
  await seedChain(h, B, ["原本的變數"]);
  await boardProposalCases(h, {
    id: B, page,
    open: (p) => openDiagram(p, h, B),
    openAi: (p) => aiDialog(p).open(),
    add: (words) => script({ name: "add_to_loopdiagram", input: { variables: [{ text: words }] } }),
    addPlaces: 1,
    change: (target, words) => script({ name: "update_loopdiagram", input: { changes: [{ id: target.id, version: target.version, text: words }] } }),
    target: (elements) => elements.find((e) => e.kind === "node" && (e.text === "原本的變數" || e.text.includes("我先改的")))!,
    reworded: (target, words) => ({ id: target.id, kind: target.kind, text: words, data: target.data }),
    shown: (p, words) => p.locator(".loop-var", { hasText: words }),
    trio: (target, a, b) => script({ name: "add_to_loopdiagram", input: { variables: [{ text: a, ref: "a" }, { text: b }], links: [{ from: "a", to: target.id }] } }),
  });

  equal(errors, [], "no page errors");
}
