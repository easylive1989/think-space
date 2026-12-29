import { describe, expect, it } from "vitest";
import { saveVersions } from "../../src/domain/save-versions";

const versions = (o: Record<string, number>) => new Map(Object.entries(o));
const save = (upserts: string[], deletes: string[], stored: Record<string, number>, o: { gone?: string[]; base?: Record<string, number>; atomic?: boolean } = {}) =>
  saveVersions([...upserts, ...deletes], upserts.length, versions(stored), new Set(o.gone ?? []), versions(o.base ?? {}), o.base !== undefined, o.atomic ?? false);

describe("saveVersions: which elements of a save are written, and as which version", () => {
  it("writes a new one as 1, and any other as the next version", () => {
    expect(save(["new", "old"], ["bye"], { old: 4, bye: 2 })).toEqual([1, 5, 3]);
  });

  it("deletes only what is there", () => {
    expect(save([], ["ghost", "gone"], { gone: 3 }, { gone: ["gone"] })).toEqual([0, 0]);
  });

  it("refuses a change made on another version, or on one not said", () => {
    expect(save(["same", "older", "unsaid"], ["gone"], { same: 1, older: 3, unsaid: 1, gone: 2 }, { gone: ["gone"], base: { same: 1, older: 2, gone: 1 } })).toEqual([2, -1, -1, -1]);
  });

  it("atomic: with one refused, nothing is written", () => {
    expect(save(["a", "b"], ["c"], { a: 1, b: 3, c: 1 }, { base: { a: 1, b: 2, c: 1 }, atomic: true })).toEqual([0, -1, 0]);
  });

  it("counts on from its own earlier writes", () => {
    expect(save(["a", "a"], ["a", "a"], { a: 1 }, { base: { a: 1 }, atomic: true })).toEqual([2, 3, 4, 0]);
  });
});
