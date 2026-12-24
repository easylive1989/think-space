import { describe, it, expect } from "vitest";
import { boardNotes } from "../src/pages/board-thumb";
import { STICKY_COLORS } from "../src/canvas/new-card";

describe("boardNotes", () => {
  it("gives a space the same few notes every time, from its id", () => {
    expect(boardNotes("space-1")).toEqual(boardNotes("space-1"));
    expect(boardNotes("space-1")).not.toEqual(boardNotes("space-2"));
  });

  it("keeps every note inside the thumbnail, in a sticky note's colour", () => {
    for (const id of ["a", "b", "space-1", "01HZXY", "長的 id 也可以"]) {
      const notes = boardNotes(id);
      expect(notes.length).toBeGreaterThanOrEqual(3);
      expect(notes.length).toBeLessThanOrEqual(5);
      for (const n of notes) {
        expect(STICKY_COLORS).toContain(n.color);
        expect(n.left).toBeGreaterThanOrEqual(0);
        expect(n.top).toBeGreaterThanOrEqual(0);
        expect(n.left + n.width).toBeLessThanOrEqual(100);
        expect(n.top + n.height).toBeLessThanOrEqual(100);
      }
    }
  });
});
