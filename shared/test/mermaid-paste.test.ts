import { describe, expect, it } from "vitest";
import { parseMermaidPaste } from "../src";

describe("pasted text", () => {
  it("reads Mermaid as people write it: each shape's words, chains, &, labels, comments and what is skipped", () => {
    const read = parseMermaidPaste([
      "```mermaid",
      "%%{init: {'theme':'base'}}%%",
      "graph TD",
      "  %% a comment",
      "  A([Start]) --> B{Is it?}",
      "  B -->|Yes| C[OK] & D[/Input/]",
      "  B -- No --> E[[Sub]]",
      "  C -.-> F((End)); D ==> F",
      "  E --- F",
      "  subgraph one",
      "    G>Flag] --> H[(Disk)]",
      "  end",
      "  classDef red fill:#f00",
      "  class A red",
      "  style B fill:#0f0",
      "  click A callback",
      "  this is not mermaid",
      "  X{{Prep}}:::red --> Y(\"Quoted #quot;words#quot;<br/>two\")",
      "```",
    ].join("\n"), 500)!;
    expect(read.mermaid).toBe(true);
    expect(read.skipped).toBe(1);
    const words = Object.fromEntries(read.paste.nodes.map((n) => [n.key, n.text]));
    expect(words).toEqual({
      A: "Start", B: "Is it?", C: "OK", D: "Input", E: "Sub", F: "End",
      G: "Flag", H: "Disk", X: "Prep", Y: "Quoted \"words\"\ntwo",
    });
    expect(read.paste.links.map((l) => `${l.from}>${l.to}${l.text ? `:${l.text}` : ""}`)).toEqual([
      "A>B", "B>C:Yes", "B>D:Yes", "B>E:No", "C>F", "D>F", "E>F", "G>H", "X>Y",
    ]);
  });

  it("reads hyphenated ids, a link written without spaces, and a node used before it is drawn", () => {
    const read = parseMermaidPaste("flowchart LR\nmy-node-->|go|other_1\nother_1 --> my-node\nmy-node[Mine]", 500)!;
    expect(read.paste.nodes.map((n) => `${n.key}:${n.text}`)).toEqual(["my-node:Mine", "other_1:other_1"]);
    expect(read.paste.links.map((l) => `${l.from}>${l.to}:${l.text}`)).toEqual(["my-node>other_1:go", "other_1>my-node:"]);
  });

  it("reads a chain, words between dashes without spaces, and counts a line cut short", () => {
    const read = parseMermaidPaste("graph TD\nA --> B --> C\nA-- 好 -->C\nC ---|停| D\nD -->", 500)!;
    expect(read.paste.links.map((l) => `${l.from}>${l.to}${l.text ? `:${l.text}` : ""}`)).toEqual(["A>B", "B>C", "A>C:好", "C>D:停"]);
    expect(read.skipped).toBe(1);
  });

  it("keeps one link from a node to another, however often it is written", () => {
    const read = parseMermaidPaste("flowchart TD\n  A --> B\n  A -->|again| B\n  A & A --> B\n  B --> A", 500)!;
    expect(read.paste.links.map((l) => `${l.from}>${l.to}:${l.text}`)).toEqual(["A>B:", "B>A:"]);
  });

  it("reads other text as one node a line, in a chain", () => {
    const read = parseMermaidPaste("- 收到文章\n\n2. 讀一遍\n  * [ ] 決定要不要留\n", 500)!;
    expect(read.mermaid).toBe(false);
    expect(read.paste.nodes.map((n) => n.text)).toEqual(["收到文章", "讀一遍", "決定要不要留"]);
    expect(read.paste.links.map((l) => `${l.from}>${l.to}`)).toEqual([
      `${read.paste.nodes[0]!.key}>${read.paste.nodes[1]!.key}`, `${read.paste.nodes[1]!.key}>${read.paste.nodes[2]!.key}`,
    ]);
    expect(parseMermaidPaste("  \n\n", 500)).toBeNull();
  });

  it("takes at most `max` nodes", () => {
    const read = parseMermaidPaste(Array.from({ length: 30 }, (_, i) => `步驟 ${i}`).join("\n"), 10)!;
    expect(read.paste.nodes).toHaveLength(10);
    expect(read.paste.links).toHaveLength(9);
    expect(read.truncated).toBe(true);
  });
});
