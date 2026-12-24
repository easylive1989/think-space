import { describe, it, expect } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { buildBoardCard, buildCard } from "@think/shared";
import { withoutBoardsOfItself } from "../src/canvas/board-cards";

const el = (e: { data: unknown }) => e.data as ExcalidrawElement;

describe("withoutBoardsOfItself", () => {
  it("leaves out a board card of the space it is in, and nothing else", () => {
    const other = el(buildBoardCard({ spaceId: "x1", x: 0, y: 0, index: "a0" }));
    const self = el(buildBoardCard({ spaceId: "here", x: 0, y: 0, index: "a1" }));
    const note = el(buildCard({ kind: "sticky", text: "", x: 0, y: 0, index: "a2" }));
    expect(withoutBoardsOfItself([other, self, note], "here")).toEqual([other, note]);
    expect(withoutBoardsOfItself([other, note], "here")).toBeNull();
  });
});
