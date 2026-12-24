import { describe, expect, it } from "vitest";
import { buildLoopLink, buildLoopNode, loopDiagramOf, type LoopItem, type LoopSign } from "../src/loop-diagram";
import { loopKey, loopsByLink, loopsOf } from "../src/loop-find";

let n = 0;
const order = () => `a${(n++).toString(36).padStart(4, "0")}`;
/** variables by name, and links "A+B" / "A-B" (and "A-B~" for a delay) */
function diagram(names: string, links: string[]): ReturnType<typeof loopDiagramOf<LoopItem>> {
  const items: LoopItem[] = names.split(" ").map((v) => buildLoopNode({ id: v, text: v, order: order() }));
  for (const l of links) {
    const m = /^(\w+)([+-])(\w+)(~?)$/.exec(l)!;
    items.push(buildLoopLink({ id: `${m[1]}${m[3]}`, from: m[1]!, to: m[3]!, sign: m[2] as LoopSign, order: order(), delay: !!m[4] }));
  }
  return loopDiagramOf(items);
}
const shown = (d: ReturnType<typeof diagram>) => loopsOf(d).loops.map((l) => `${l.label}:${l.nodes.join(">")}`);

describe("loops", () => {
  it("finds a loop, reinforcing when its − are even, balancing when odd", () => {
    expect(shown(diagram("A B C", ["A+B", "B+C", "C+A"]))).toEqual(["R1:A>B>C"]);
    expect(shown(diagram("A B C", ["A+B", "B-C", "C+A"]))).toEqual(["B1:A>B>C"]);
    expect(shown(diagram("A B C", ["A-B", "B-C", "C+A"]))).toEqual(["R1:A>B>C"]);
    const [loop] = loopsOf(diagram("A B C", ["A+B", "B-C", "C+A"])).loops;
    expect(loop).toMatchObject({ kind: "B", minus: 1, links: ["AB", "BC", "CA"], key: "AB BC CA" });
    expect(loopKey(["CA", "AB", "BC"])).toBe("AB BC CA");
  });

  it("finds every loop: two sharing variables, two links each way, none on a line", () => {
    // the sketch's: 閱讀量 R、待讀壓力 B, and B2 through both (one −)
    const d = diagram("Read Idea Write Want Inbox Press Skip", [
      "Read+Idea", "Idea+Write", "Write+Want", "Want+Read",
      "Inbox+Press", "Press+Skip", "Skip-Inbox",
      "Read+Inbox", "Press-Want",
    ]);
    expect(shown(d)).toEqual([
      "B1:Inbox>Press>Skip",
      "R1:Read>Idea>Write>Want",
      "B2:Read>Inbox>Press>Want",
    ]);
    expect(shown(diagram("A B", ["A+B", "B-A"]))).toEqual(["B1:A>B"]);
    expect(shown(diagram("A B C", ["A+B", "B+C"]))).toEqual([]);
    expect(shown(diagram("A B C D", ["A+B", "B+A", "C+D", "D+C", "B+C"]))).toEqual(["R1:A>B", "R2:C>D"]);
  });

  it("numbers fewer variables first, then by the order they were made in; lists each link's loops", () => {
    const d = diagram("A B C D", ["A+B", "B+C", "C+A", "C+D", "D-C", "B-A"]);
    const { loops } = loopsOf(d);
    expect(loops.map((l) => `${l.label}:${l.nodes.join("")}`)).toEqual(["B1:AB", "B2:CD", "R1:ABC"]);
    expect(loopsByLink(loops).get("AB")!.map((l) => l.label)).toEqual(["B1", "R1"]);
  });

  it("stops at the most it lists, or after so many steps, and says there are more", () => {
    // every variable linked to every other: very many loops
    const names = Array.from({ length: 9 }, (_, i) => `V${i}`);
    const links = names.flatMap((a) => names.filter((b) => b !== a).map((b) => `${a}+${b}`));
    const d = diagram(names.join(" "), links);
    const some = loopsOf(d, { max: 20 });
    expect(some.loops).toHaveLength(20);
    expect(some.more).toBe(true);
    const cut = loopsOf(d, { budget: 500 });
    expect(cut.more).toBe(true);
    expect(cut.loops.length).toBeLessThan(100);
    const t = performance.now();
    const all = loopsOf(d);
    expect(all.loops).toHaveLength(100);
    expect(performance.now() - t).toBeLessThan(500);
    expect(loopsOf(diagram("A B C", ["A+B", "B+C", "C+A"])).more).toBe(false);
  });

  it("says there are more only when there are: exactly the most it lists is all of them", () => {
    // a hub with a loop out and back to each spoke
    const hub = (spokes: number) => {
      const names = Array.from({ length: spokes }, (_, i) => `S${i}`);
      return diagram(["H", ...names].join(" "), names.flatMap((v) => [`H+${v}`, `${v}+H`]));
    };
    const all = loopsOf(hub(100));
    expect(all.loops).toHaveLength(100);
    expect(all.more).toBe(false);
    const cut = loopsOf(hub(101));
    expect(cut.loops).toHaveLength(100);
    expect(cut.more).toBe(true);
  });

  it("a long line of variables before a small loop does not use up the search", () => {
    const names = Array.from({ length: 650 }, (_, i) => `V${i}`);
    const links = names.slice(1).map((v, i) => `V${i}+${v}`);
    const { loops, more } = loopsOf(diagram(names.join(" "), [...links, "V649+V640"]));
    expect(loops.map((l) => l.nodes.length)).toEqual([10]);
    expect(more).toBe(false);
  });
});
