import { describe, expect, it } from "vitest";
import { keepsVersion } from "../../src/domain/article-history";
import { MAX_VERSION_BYTES, MAX_VERSIONS, versionsToDrop } from "../../src/domain/article-version-limits";

const MIN = 60_000;

describe("keepsVersion", () => {
  const before = { title: "T", body: "old", updatedAt: 100 * MIN };
  it("keeps the first version an article has", () => {
    expect(keepsVersion(before, { now: 101 * MIN, cause: "edit" })).toBe(true);
  });
  it("skips words replaced within ten minutes while the owner edits", () => {
    expect(keepsVersion(before, { now: 109 * MIN, cause: "edit", lastKeptAt: 100 * MIN })).toBe(false);
  });
  it("keeps words that stood ten minutes or more", () => {
    expect(keepsVersion(before, { now: 110 * MIN, cause: "edit", lastKeptAt: 50 * MIN })).toBe(true);
  });
  it("keeps one an hour while the owner goes on editing", () => {
    const editing = { ...before, updatedAt: 160 * MIN };
    expect(keepsVersion(editing, { now: 162 * MIN, cause: "edit", lastKeptAt: 101 * MIN })).toBe(false);
    expect(keepsVersion(editing, { now: 162 * MIN, cause: "edit", lastKeptAt: 100 * MIN })).toBe(true);
  });
  it("always keeps the words before AI, a restore or another writer", () => {
    for (const cause of ["ai", "restore", "other"] as const) {
      expect(keepsVersion(before, { now: 101 * MIN, cause, lastKeptAt: 100 * MIN })).toBe(true);
    }
  });
  it("keeps nothing of an empty article", () => {
    expect(keepsVersion({ ...before, body: "  \n" }, { now: 200 * MIN, cause: "ai" })).toBe(false);
  });
});

describe("versionsToDrop", () => {
  const v = (id: string, parts: number[]) => ({ id, parts });
  it("drops the oldest past the most versions", () => {
    const versions = Array.from({ length: MAX_VERSIONS + 2 }, (_, i) => v(`v${i}`, [i]));
    // newest first: the last two are the oldest
    expect(versionsToDrop(versions, new Map(versions.map((x, i) => [i, 1])))).toEqual([`v${MAX_VERSIONS + 1}`, `v${MAX_VERSIONS}`]);
  });
  it("drops the oldest while the parts they keep go past the bytes, keeping the newest one", () => {
    const sizes = new Map([[1, 1_500_000], [2, 900_000], [3, 3_000_000]]);
    expect(versionsToDrop([v("a", [1]), v("b", [1, 2]), v("c", [2])], sizes)).toEqual(["c", "b"]);
    expect(versionsToDrop([v("big", [3]), v("old", [1])], sizes)).toEqual(["old"]);
  });
  it("drops nothing within the limits, up to exactly 30 versions and exactly the bytes", () => {
    expect(versionsToDrop([], new Map())).toEqual([]);
    const versions = Array.from({ length: MAX_VERSIONS }, (_, i) => v(`v${i}`, [i]));
    expect(versionsToDrop(versions, new Map(versions.map((_, i) => [i, 1])))).toEqual([]);
    expect(versionsToDrop([v("a", [1]), v("b", [2])], new Map([[1, MAX_VERSION_BYTES - 1], [2, 1]]))).toEqual([]);
    expect(versionsToDrop([v("a", [1]), v("b", [2])], new Map([[1, MAX_VERSION_BYTES], [2, 1]]))).toEqual(["b"]);
  });
  it("counts a part shared by versions once", () => {
    const sizes = new Map([[1, 1_000_000], [2, 500_000]]);
    expect(versionsToDrop([v("a", [1, 2]), v("b", [1, 2]), v("c", [1])], sizes)).toEqual([]);
  });
});
