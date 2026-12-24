import { describe, it, expect } from "vitest";
import { emptyLibrary, isLibraryItems, saveLibrary } from "../../src/domain/library";

const item = (id: string) => ({ id, status: "published", created: 1, elements: [{ id: `${id}-e`, type: "rectangle" }] });

describe("Library", () => {
  it("starts empty, at version 0", () => {
    expect(emptyLibrary()).toEqual({ items: [], version: 0, updatedAt: 0 });
  });

  it("takes an array of items, each with an id and its elements", () => {
    expect(isLibraryItems([])).toBe(true);
    expect(isLibraryItems([item("a"), item("b")])).toBe(true);
    expect(isLibraryItems({})).toBe(false);
    expect(isLibraryItems([{ id: "a" }])).toBe(false);
    expect(isLibraryItems([{ id: 1, elements: [] }])).toBe(false);
    expect(isLibraryItems([null])).toBe(false);
    expect(isLibraryItems([{ id: "a", elements: [null] }])).toBe(false);
  });

  it("is written whole on the version it was read at, and moves on a version", () => {
    const first = saveLibrary(emptyLibrary(), [item("a")], 0, 5);
    expect(first).toEqual({ ok: true, library: { items: [item("a")], version: 1, updatedAt: 5 } });
    if (!first.ok) throw new Error();
    expect(saveLibrary(first.library, [], 0, 6)).toEqual({ ok: false, current: first.library });
    expect(saveLibrary(first.library, [], 1, 6)).toEqual({ ok: true, library: { items: [], version: 2, updatedAt: 6 } });
  });
});
