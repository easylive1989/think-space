import { describe, expect, it } from "vitest";
import { buildLoopLink, buildLoopNode, loopDiagramOf, loopsOf, type LoopItem, type LoopSign } from "@think/shared";
import { layoutKey, layoutLoops, neighbour, placeMarks, SNAP, type LoopLayout, type PlacedVar } from "../src/loopdiagram/layout";

const key = (i: number) => `k${String(i).padStart(5, "0")}`;
let made = 0;
/** variables by name, and links "A+B" / "A-B" */
function items(names: string, links: string[]): LoopItem[] {
  const out: LoopItem[] = names.split(" ").filter(Boolean).map((v) => buildLoopNode({ id: v, text: v, order: key(made++) }));
  for (const l of links) {
    const m = /^(\w+)([+-])(\w+)$/.exec(l)!;
    out.push(buildLoopLink({ id: `${m[1]}${m[3]}`, from: m[1]!, to: m[3]!, sign: m[2] as LoopSign, order: key(made++) }));
  }
  return out;
}
const size = () => ({ w: 90, h: 30 });
function lay(list: LoopItem[], sizeOf: (id: string) => { w: number; h: number } = size) {
  const d = loopDiagramOf(list);
  const { loops } = loopsOf(d);
  return { d, loops, layout: layoutLoops(d, loops, sizeOf) };
}
const cx = (n: PlacedVar) => n.x + n.w / 2;
const cy = (n: PlacedVar) => n.y + n.h / 2;

/** what every layout keeps to: variables apart (with room round them), each line from one edge to the other */
function check(l: LoopLayout) {
  const nodes = [...l.nodes.values()];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!, b = nodes[j]!;
      const apart = a.x + a.w + 20 <= b.x || b.x + b.w + 20 <= a.x || a.y + a.h + 20 <= b.y || b.y + b.h + 20 <= a.y;
      if (!apart) throw new Error(`${a.id} and ${b.id} are too near`);
    }
  }
  const offEdge = (n: PlacedVar, [x, y]: [number, number]) => {
    const dx = Math.max(n.x - x, 0, x - (n.x + n.w));
    const dy = Math.max(n.y - y, 0, y - (n.y + n.h));
    return Math.max(dx, dy);
  };
  for (const link of l.links.values()) {
    expect(offEdge(l.nodes.get(link.from)!, link.start)).toBeCloseTo(6, 0);
    expect(offEdge(l.nodes.get(link.to)!, link.end)).toBeCloseTo(6, 0);
  }
  for (const n of nodes) {
    expect(n.x).toBeGreaterThanOrEqual(l.bounds.x - 0.01);
    expect(n.y).toBeGreaterThanOrEqual(l.bounds.y - 0.01);
    expect(n.x + n.w).toBeLessThanOrEqual(l.bounds.x + l.bounds.w + 0.01);
    expect(n.y + n.h).toBeLessThanOrEqual(l.bounds.y + l.bounds.h + 0.01);
  }
}

describe("a causal loop diagram laid out", () => {
  it("puts a loop's variables round a ring", () => {
    const { layout } = lay(items("A B C D E F", ["A+B", "B+C", "C+D", "D+E", "E+F", "F-A"]));
    check(layout);
    const ns = [...layout.nodes.values()];
    const mx = ns.reduce((s, n) => s + cx(n), 0) / ns.length;
    const my = ns.reduce((s, n) => s + cy(n), 0) / ns.length;
    const r = ns.map((n) => Math.hypot(cx(n) - mx, cy(n) - my));
    expect(Math.max(...r) / Math.min(...r)).toBeLessThan(1.35);
    // round in the order of its links: each next one turns the same way
    const angle = (id: string) => Math.atan2(cy(layout.nodes.get(id)!) - my, cx(layout.nodes.get(id)!) - mx);
    const turns = "ABCDEF".split("").map((v, i, all) => {
      let t = angle(all[(i + 1) % all.length]!) - angle(v);
      while (t <= -Math.PI) t += 2 * Math.PI;
      while (t > Math.PI) t -= 2 * Math.PI;
      return Math.sign(t);
    });
    expect(new Set(turns).size).toBe(1);
  });

  it("lays two loops sharing variables side by side, each its own ring, none on top of another", () => {
    const { layout, loops } = lay(items("Read Idea Write Want Inbox Press Skip", [
      "Read+Idea", "Idea+Write", "Write+Want", "Want+Read",
      "Inbox+Press", "Press+Skip", "Skip-Inbox",
      "Read+Inbox", "Press-Want",
    ]));
    check(layout);
    expect(loops).toHaveLength(3);
    // the small loop's own variables are nearer each other than to the far side of the big one
    const dist = (a: string, b: string) => Math.hypot(cx(layout.nodes.get(a)!) - cx(layout.nodes.get(b)!), cy(layout.nodes.get(a)!) - cy(layout.nodes.get(b)!));
    expect(dist("Press", "Skip")).toBeLessThan(dist("Skip", "Idea"));
  });

  it("places variables on no loop, and blocks not linked left to right", () => {
    const { layout } = lay(items("A B C D E F G", ["A+B", "B-A", "B+C", "C+D", "E+F", "F+G"]));
    check(layout);
    const right = (ids: string[]) => Math.max(...ids.map((id) => layout.nodes.get(id)!).map((n) => n.x + n.w));
    const left = (ids: string[]) => Math.min(...ids.map((id) => layout.nodes.get(id)!.x));
    expect(left(["E", "F", "G"])).toBeGreaterThan(right(["A", "B", "C", "D"]));
    // a variable alone is a block too
    const alone = lay(items("A B C", ["A+B"])).layout;
    check(alone);
    expect(alone.nodes.get("C")!.x).toBeGreaterThan(alone.nodes.get("B")!.x + alone.nodes.get("B")!.w);
  });

  it("starts a new row when one is full", () => {
    const names = Array.from({ length: 40 }, (_, i) => `V${i}`);
    const { layout } = lay(items(names.join(" "), []), () => ({ w: 160, h: 40 }));
    check(layout);
    expect(layout.bounds.w).toBeLessThanOrEqual(2400);
    expect(layout.nodes.get("V39")!.y).toBeGreaterThan(layout.nodes.get("V0")!.y);
  });

  it("lays the same diagram out the same way, and its key says when it would change", () => {
    const list = items("A B C D", ["A+B", "B+C", "C-A", "C+D", "D+B"]);
    const a = lay(list).layout;
    const b = lay(list).layout;
    expect([...a.nodes.values()]).toEqual([...b.nodes.values()]);
    expect([...a.links.values()]).toEqual([...b.links.values()]);
    const d = loopDiagramOf(list);
    expect(layoutKey(d, () => ({ w: 90, h: 30 }))).toBe(layoutKey(d, () => ({ w: 93, h: 27 })));
    expect(layoutKey(d, () => ({ w: 90, h: 30 }))).not.toBe(layoutKey(d, () => ({ w: 90 + SNAP, h: 30 })));
  });

  it("bends a loop's links away from its middle, and two links between the same two apart", () => {
    const { layout } = lay(items("A B C D", ["A+B", "B+C", "C+D", "D+A"]));
    const ns = [...layout.nodes.values()];
    const mx = ns.reduce((s, n) => s + cx(n), 0) / ns.length;
    const my = ns.reduce((s, n) => s + cy(n), 0) / ns.length;
    for (const l of layout.links.values()) {
      const chord = Math.hypot((l.start[0] + l.end[0]) / 2 - mx, (l.start[1] + l.end[1]) / 2 - my);
      expect(Math.hypot(l.ctrl[0] - mx, l.ctrl[1] - my)).toBeGreaterThan(chord);
      // the sign on the outside too, near the head
      expect(Math.hypot(l.sign.x - mx, l.sign.y - my)).toBeGreaterThan(chord);
      expect(Math.hypot(l.sign.x - l.end[0], l.sign.y - l.end[1])).toBeLessThan(Math.hypot(l.sign.x - l.start[0], l.sign.y - l.start[1]));
    }
    const two = lay(items("A B", ["A+B", "B-A"])).layout;
    const ab = two.links.get("AB")!, ba = two.links.get("BA")!;
    const a = two.nodes.get("A")!, b = two.nodes.get("B")!;
    // which side of the line from A to B each control point is on
    const sideOf = (p: [number, number]) => Math.sign((cx(b) - cx(a)) * (p[1] - cy(a)) - (cy(b) - cy(a)) * (p[0] - cx(a)));
    expect(sideOf(ab.ctrl)).toBe(-sideOf(ba.ctrl));
  });

  it("marks each loop in its middle, which way it turns, off the variables", () => {
    const { layout, loops } = lay(items("A B C D Q", ["A+B", "B+C", "C+D", "D+A", "A+Q", "Q-A"]));
    const marks = placeMarks(layout, loops, (k) => (k === loops[0]!.key ? "成長引擎" : undefined));
    expect(marks.size).toBe(2);
    for (const m of marks.values()) {
      for (const n of layout.nodes.values()) {
        const apart = m.box.x + m.box.w <= n.x || n.x + n.w <= m.box.x || m.box.y + m.box.h <= n.y || n.y + n.h <= m.box.y;
        expect(apart).toBe(true);
      }
    }
    const [m1, m2] = [...marks.values()];
    const apart = m1!.box.x + m1!.box.w <= m2!.box.x || m2!.box.x + m2!.box.w <= m1!.box.x || m1!.box.y + m1!.box.h <= m2!.box.y || m2!.box.y + m2!.box.h <= m1!.box.y;
    expect(apart).toBe(true);
    // A > B > C > D: each next one turns clockwise on the page (y down) when the ring goes that way
    const big = loops.find((l) => l.nodes.length === 4)!;
    const ring = big.nodes.map((id) => layout.nodes.get(id)!);
    let area = 0;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!; area += cx(p) * cy(q) - cx(q) * cy(p); });
    expect(marks.get(big.key)!.clockwise).toBe(area > 0);
  });

  it("moves the arrow keys to the nearest variable that way", () => {
    const list = items("A B C", []);
    const layout = layoutLoops(loopDiagramOf(list), [], size);
    expect(neighbour(layout, "A", "ArrowRight")).toBe("B");
    expect(neighbour(layout, "B", "ArrowLeft")).toBe("A");
    expect(neighbour(layout, "A", "ArrowLeft")).toBeNull();
    expect(neighbour(layout, "A", "ArrowUp")).toBeNull();
  });

  it("lays 500 elements out in time, nothing on top of anything", () => {
    // 40 loops of 5 variables, each linked on to the next loop, and a few across: 200 variables, 300 links
    const names: string[] = [];
    const links: string[] = [];
    for (let g = 0; g < 40; g++) {
      for (let i = 0; i < 5; i++) names.push(`V${g}x${i}`);
      for (let i = 0; i < 5; i++) links.push(`V${g}x${i}${i === 4 ? "-" : "+"}V${g}x${(i + 1) % 5}`);
      if (g < 39) links.push(`V${g}x2+V${g + 1}x0`);
      if (g % 2 === 0 && g < 38) links.push(`V${g + 2}x3-V${g}x1`);
    }
    const pairs = new Set(links.map((l) => l.replace(/[+-]/, ">")));
    for (let i = 0; links.length < 300; i++) {
      const [a, b] = [names[(i * 37) % 200]!, names[(i * 53 + 11) % 200]!];
      if (a === b || pairs.has(`${a}>${b}`)) continue;
      pairs.add(`${a}>${b}`);
      links.push(`${a}${i % 3 ? "+" : "-"}${b}`);
    }
    const list = items(names.join(" "), links);
    const d = loopDiagramOf(list);
    const { loops } = loopsOf(d);
    // the quickest of five (a busy machine is slow now and then, and the first runs are not compiled yet)
    let took = Infinity;
    let layout!: LoopLayout;
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      layout = layoutLoops(d, loops, size);
      took = Math.min(took, performance.now() - t);
    }
    expect(took).toBeLessThan(100);
    check(layout);
    expect(layout.nodes.size).toBe(200);
  });
});
