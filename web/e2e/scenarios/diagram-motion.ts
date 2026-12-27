import type { Page } from "playwright-core";
import { buildLoopLink, buildLoopNode, mindNodesOf, orderBetween } from "@think/shared";
import { equal, eventually, visible } from "../assert";
import { getElements, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** Diagrams go to their new places (docs/adr/0119-diagrams-move.md): the boxes slide with their lines, the view flies. */
export async function run(h: Harness) {
  const make = async (name: string, kind: string) => (await (await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind }) })).json()).id as string;
  const map = await make("讀書計畫", "mindmap");
  const centre = mindNodesOf(await getElements(h, map))[0]!;
  const node = (id: string, parent: string, order: string, text: string) => ({ id: `nodeseed${id}`, kind: "node" as const, text, data: { type: "mind" as const, parent, order } });
  await putElements(h, map, [
    ...["甲", "乙", "丙", "丁"].map((t, i) => node(`${i}`, centre.id, `a${i}`, t)),
    ...["一", "二", "三", "四"].map((t, i) => node(`0${i}`, "nodeseed0", `a${i}`, t)),
  ]);

  const page = await h.newPage({ loggedIn: true, motion: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${h.baseUrl}/s/${map}`);
  await visible(page.locator(".mind-node.centre"));
  await page.waitForTimeout(600);
  await watch(page);

  // 1. a branch folds: the others slide to close up, their lines with them, and end where the layout has them
  await page.locator('.mind-node[data-id="nodeseed0"]').hover();
  await take(page);
  await page.locator('.mind-node[data-id="nodeseed0"] .mind-fold').click();
  await eventually(() => page.locator(".mind-node").count(), 5, "folded");
  await settled(page);
  const folded = await take(page);
  equal([folded.slid > 2, folded.lines > 2, folded.apart < 1.5], [true, true, true], `the boxes slide with their lines ${JSON.stringify(folded)}`);
  // unfolded: they come out again
  await page.locator('.mind-node[data-id="nodeseed0"] .mind-badge').click();
  if (SHOTS) { await page.waitForTimeout(60); await page.screenshot({ path: `${SHOTS}/diagram-unfold.png` }); }
  await eventually(() => page.locator(".mind-node").count(), 9, "unfolded");
  await settled(page);
  equal((await take(page)).slid > 2, true, "room is made for them");

  // 2. a node added, and its words typed at once: none is lost, and the words do not move under them
  await page.locator('.mind-node[data-id="nodeseed1"]').click();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"));
  await page.keyboard.type("馬上打字");
  await page.keyboard.press("Enter");
  await eventually(async () => mindNodesOf(await getElements(h, map)).some((n) => n.text === "馬上打字"), true, "typed while the rest made room");
  await settled(page);

  // 3. another arrangement: every node ends where a fresh page has it, though the map was scrolled on the way
  await page.getByRole("button", { name: "顯示全部" }).click();
  await settled(page);
  await take(page);
  await arrange(page);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 40);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/diagram-arrange.png` });
  await settled(page);
  const arranged = await take(page);
  equal([arranged.slid > 4, arranged.lines > 0], [true, true], `the map is arranged anew ${JSON.stringify(arranged)}`);
  const ends = await places(page, ".mind-node");
  await eventually(async () => mindNodesOf(await getElements(h, map)).find((n) => n.data.parent === null)?.data.layout, "right", "saved");
  const fresh = await h.newPage({ loggedIn: true });
  await fresh.goto(`${h.baseUrl}/s/${map}`);
  await visible(fresh.locator(".mind-node.centre"));
  await eventually(() => places(fresh, ".mind-node"), ends, "where they belong");
  await fresh.close();

  // 4. the view: 顯示全部 and the zoom buttons fly there; the wheel is the hand itself
  await take(page);
  const zoomIn = page.getByRole("button", { name: "放大" });
  await zoomIn.click();
  await zoomIn.click();
  await settled(page);
  equal((await take(page)).flown > 0, true, "the zoom button flies");
  const zoomed = await page.locator(".mind-layer").evaluate((el) => [new DOMMatrix(getComputedStyle(el).transform).a, new DOMMatrix((el as HTMLElement).style.transform).a].map((z) => z.toFixed(3)));
  equal(zoomed[0], zoomed[1], "and lands on its zoom");
  await page.mouse.move(700, 450);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await page.waitForTimeout(100);
  equal((await take(page)).flown, 0, "the wheel does not");
  await page.getByRole("button", { name: "顯示全部" }).click();
  await settled(page);
  equal((await take(page)).flown > 0, true, "顯示全部 flies");

  // 5. a loop diagram laid out again: the same
  const loops = await make("學習的循環", "loops");
  let order: string | null = null;
  const next = () => (order = orderBetween(order, null));
  const vars = ["讀書時間", "理解", "興趣", "疲勞"].map((text, i) => buildLoopNode({ id: `varseed${i}`, text, order: next() }));
  await putElements(h, loops, [...vars, ...[[0, 1], [1, 2], [2, 0], [0, 3]].map(([a, b]) => buildLoopLink({ from: `varseed${a}`, to: `varseed${b}`, order: next() }))]);
  await page.goto(`${h.baseUrl}/s/${loops}`);
  await visible(page.locator(".loop-var").first());
  await page.waitForTimeout(600);
  await watch(page);
  await page.locator('.loop-var[data-node="varseed2"] .loop-words').click();
  await take(page);
  await page.keyboard.press("Delete");
  await eventually(() => page.locator(".loop-var").count(), 3, "one fewer");
  await settled(page);
  const again = await take(page);
  equal([again.slid > 0, again.lines > 0], [true, true], `the variables slide with their links ${JSON.stringify(again)}`);

  // 6. one who asked for less motion: there at once
  const calm = await h.newPage({ loggedIn: true });
  await calm.goto(`${h.baseUrl}/s/${map}`);
  await visible(calm.locator(".mind-node.centre"));
  await watch(calm);
  await calm.locator(".mind-node.centre").click();
  await calm.getByRole("button", { name: "放大" }).click();
  await calm.getByRole("button", { name: "左右", exact: true }).click();
  await calm.waitForTimeout(300);
  const still = await take(calm);
  equal([still.slid, still.lines, still.flown], [0, 0, 0], "nothing moves");
  equal(errors, [], "no errors");
}

const arrange = (page: Page) => page.getByRole("button", { name: "往右" }).click();
const places = (page: Page, of: string) => page.locator(of).evaluateAll((els) => els.map((el) => {
  const s = (el as HTMLElement).style;
  return [el.id, s.left, s.top, s.translate].join(" ");
}).sort());
/** the diagram is at rest (the mascot breathes on) */
const settled = (page: Page) => page.waitForFunction(() => performance.now() - (window as any).__at > 150
  && !document.getAnimations().some((a) => a.playState === "running" && ((a.effect as KeyframeEffect).target as Element).closest(".mind-layer, .loop-layer")),
null, { timeout: 5000 });
const take = (page: Page) => page.evaluate(() => (window as any).__take()) as Promise<{ slid: number; lines: number; flown: number; apart: number }>;

/** what slid, which lines went along, how far a line's end was ever from its box, and how often the view flew */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as any;
  let slid = new Set<string>(), lines = new Set<string>(), flown = 0, apart = 0;
  w.__at = performance.now();
  w.__take = () => { const all = { slid: slid.size, lines: lines.size, flown, apart }; slid = new Set(); lines = new Set(); flown = 0; apart = 0; return all; };
  let d = new Map<string, string>();
  w.__frame = () => {
    for (const el of document.querySelectorAll<HTMLElement>(".mind-node, .loop-var")) if (el.style.translate) { slid.add(el.id); w.__at = performance.now(); }
    const now = new Map<string, string>();
    for (const el of document.querySelectorAll<SVGPathElement>(".mind-edges path, .loop-line")) {
      const id = el.dataset.to ?? el.closest<SVGElement>("[data-link]")!.dataset.link!;
      now.set(id, el.getAttribute("d")!);
      if (slid.size && d.has(id) && d.get(id) !== now.get(id)) lines.add(id);
      const box = el.dataset.to && document.querySelector<HTMLElement>(`.mind-node[data-id="${id}"]`);
      if (box && box.style.translate) {
        // the line's end, against the box it ends at
        const p = el.getPointAtLength(el.getTotalLength());
        const m = el.getScreenCTM()!;
        const r = box.getBoundingClientRect();
        const x = p.x * m.a + m.e, y = p.y * m.d + m.f;
        apart = Math.max(apart, r.left - x, x - r.right, r.top - y, y - r.bottom);
      }
    }
    d = now;
    requestAnimationFrame(w.__frame);
  };
  requestAnimationFrame(w.__frame);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...args) {
    if (this.matches(".mind-layer, .loop-layer") && JSON.stringify(args[0]).includes("scale")) flown++;
    return animate.apply(this, args as never);
  };
});
