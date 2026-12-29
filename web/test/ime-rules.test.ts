import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, sourceFiles } from "../../scripts/arch/imports";
import { isImeKey } from "../src/ui/ime";

/** Enter where nothing is typed: a tree, a diagram's node, a quote taken whole; the words are typed somewhere else */
const NOT_TYPED: Record<string, string[]> = {
  "web/src/mindmap/MindMapPage.tsx": ['if (e.key === "Enter" && !e.altKey)'],
  "web/src/loopdiagram/LoopDiagramPage.tsx": ['else if (e.key === "Enter" && connecting.target)', 'if (e.key === "Enter" || e.key === "F2")'],
  "web/src/ask/AskPage.tsx": ['if (e.key === "Enter" && citeOf(e))'],
  // the menu's keys come from the editor's suggestion plugin, which gets none while words are being chosen
  "web/src/cards/MentionMenu.tsx": ['if (key === "Enter")'],
};
/** how far above it, in the same handler, the check may be */
const NEAR = 25;

describe("an input method's Enter", () => {
  it("is asked about wherever Enter does something to what is typed", () => {
    const missing = sourceFiles("web/src").flatMap((file) => {
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      return lines.flatMap((line, i) => {
        if (!/key === "Enter"/.test(line) || NOT_TYPED[file]?.some((known) => line.includes(known))) return [];
        return lines.slice(Math.max(0, i - NEAR), i + 1).some((l) => l.includes("isImeKey(")) ? [] : [`${file}:${i + 1}: ask isImeKey (ui/ime.ts) first`];
      });
    });
    expect(missing).toEqual([]);
  });

  it("knows a key pressed while words are chosen, Safari's confirming one too, from React and from the page", () => {
    const key = (isComposing: boolean, keyCode: number) => ({ isComposing, keyCode });
    expect([key(true, 13), key(false, 229), key(false, 13)].map(isImeKey)).toEqual([true, true, false]);
    expect(isImeKey({ nativeEvent: key(true, 13) })).toBe(true);
  });
});
