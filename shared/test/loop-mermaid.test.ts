import { describe, expect, it } from "vitest";
import { buildLoopChart, buildLoopLink, buildLoopNode, loopDiagramOf, LOOP_PASTE_MAX } from "../src/loop-diagram";
import { loopMermaid, parseLoopPaste, readSign, signWords } from "../src/loop-mermaid";
import { pasteLoops } from "../src/loop-ops";

const d = loopDiagramOf([
  buildLoopChart({ id: "c" }),
  buildLoopNode({ id: "a", text: "閱讀量", order: "a0" }),
  buildLoopNode({ id: "b", text: "待讀\n壓力 \"真的\" #1 <b>", order: "a1" }),
  buildLoopNode({ id: "x", text: "想讀 [[art1|那篇]]", order: "a2" }),
  buildLoopLink({ id: "ab", from: "a", to: "b", order: "a3" }),
  buildLoopLink({ id: "bx", from: "b", to: "x", order: "a4", sign: "-", delay: true }),
  buildLoopLink({ id: "xa", from: "x", to: "a", order: "a5" }),
]);

describe("a loop diagram written as Mermaid", () => {
  it("writes each variable, its words escaped, and each link's sign and delay", () => {
    expect(loopMermaid(d)).toBe([
      "flowchart LR",
      "  n1[\"閱讀量\"]",
      "  n2[\"待讀<br>壓力 #quot;真的#quot; #35;1 #lt;b#gt;\"]",
      "  n3[\"想讀 [[art1|那篇]]\"]",
      "  n1 -->|\"+\"| n2",
      "  n2 -->|\"− 延遲\"| n3",
      "  n3 -->|\"+\"| n1",
      "",
    ].join("\n"));
    expect(signWords({ data: { sign: "-" } })).toBe("−");
  });

  it("writes only the variables asked for and the links between them, a variable's words as given", () => {
    expect(loopMermaid(d, { from: ["x", "a"], text: (n) => n.text.replace(/\[\[\w+\|([^\]]*)\]\]/g, "$1") }))
      .toBe("flowchart LR\n  n1[\"閱讀量\"]\n  n2[\"想讀 那篇\"]\n  n2 -->|\"+\"| n1\n");
  });

  it("reads a link's words as its sign and delay", () => {
    for (const w of ["", "+", "＋", "s", "S", "同", " + "]) expect(readSign(w)).toEqual({ sign: "+", delay: false });
    for (const w of ["-", "−", "－", "–", "o", "反"]) expect(readSign(w)).toEqual({ sign: "-", delay: false });
    expect(readSign("+ 延遲")).toEqual({ sign: "+", delay: true });
    expect(readSign("− //")).toEqual({ sign: "-", delay: true });
    expect(readSign("延遲")).toEqual({ sign: "+", delay: true });
    expect(readSign("‖ -")).toEqual({ sign: "-", delay: true });
    expect(readSign("增加")).toBeNull();
    expect(readSign("+-")).toBeNull();
  });

  it("reads back what it wrote: the same variables and links", () => {
    const read = parseLoopPaste(loopMermaid(d))!;
    expect(read.skipped).toBe(0);
    expect(read.truncated).toBe(false);
    expect(read.paste.nodes.map((n) => n.text)).toEqual(["閱讀量", "待讀\n壓力 \"真的\" #1 <b>", "想讀 [[art1|那篇]]"]);
    const key = new Map(read.paste.nodes.map((n, i) => [n.key, ["a", "b", "x"][i]]));
    expect(read.paste.links.map((l) => `${key.get(l.from)}${l.sign}${key.get(l.to)}${l.delay ? "~" : ""}`)).toEqual(["a+b", "b-x~", "x+a"]);
  });

  it("reads Mermaid as written, counting links whose words are not a sign as not understood", () => {
    const read = parseLoopPaste("```mermaid\ngraph TD\n  A[人口] -->|+| B[出生]\n  B --> A\n  A -- 死 --> C(死亡)\n  C -->|−| A\n  B -->|多| C\n```")!;
    expect(read.paste.nodes.map((n) => n.text)).toEqual(["人口", "出生", "死亡"]);
    expect(read.paste.links).toHaveLength(3);
    expect(read.paste.links.map((l) => l.sign)).toEqual(["+", "+", "-"]);
    expect(read.skipped).toBe(2);
  });

  it("reads other text as one variable a line, not linked", () => {
    const read = parseLoopPaste("- 閱讀量\n- 想法\n\n寫作\n")!;
    expect(read.paste.nodes.map((n) => n.text)).toEqual(["閱讀量", "想法", "寫作"]);
    expect(read.paste.links).toEqual([]);
    expect(parseLoopPaste(" \n ")).toBeNull();
  });

  it("cuts a paste at the most it may add", () => {
    const read = parseLoopPaste(Array.from({ length: LOOP_PASTE_MAX + 3 }, (_, i) => `v${i}`).join("\n"))!;
    expect(read.paste.nodes).toHaveLength(LOOP_PASTE_MAX);
    expect(read.truncated).toBe(true);
  });

  it("joins a paste's variables to the ones there by their words", () => {
    const read = parseLoopPaste("flowchart LR\n  p[\"閱讀量\"] -->|\"−\"| q[\"想讀 那篇\"]\n  q -->|\"+ 延遲\"| r[\"新的\"]")!;
    let n = 0;
    const { changes, nodes } = pasteLoops(d, read.paste, () => `new${n++}`);
    expect(nodes).toEqual(["a", "x", "new0"]);
    expect(changes.map((c) => c.after)).toMatchObject([
      { id: "new0", text: "新的" },
      { kind: "link", data: { from: "a", to: "x", sign: "-" } },
      { kind: "link", data: { from: "x", to: "new0", sign: "+", delay: true } },
    ]);
  });
});
