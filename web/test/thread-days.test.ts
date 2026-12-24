import { describe, expect, it } from "vitest";
import { threadDays } from "../src/ask/thread-days";

const at = (iso: string) => Date.parse(iso);

describe("threadDays", () => {
  // 2026-12-03 00:30 in Taipei
  const now = at("2026-12-02T16:30:00Z");
  it("groups by the Taipei day, newest first, leaving out empty groups", () => {
    const threads = [
      { id: "old", updatedAt: at("2026-11-01T00:00:00Z") },
      { id: "today2", updatedAt: at("2026-12-02T16:10:00Z") },
      { id: "yesterday", updatedAt: at("2026-12-02T10:00:00Z") },
      { id: "today1", updatedAt: at("2026-12-02T16:20:00Z") },
      { id: "week", updatedAt: at("2026-11-28T03:00:00Z") },
    ];
    expect(threadDays(threads, now).map((g) => [g.day, g.threads.map((x) => x.id)])).toEqual([
      ["today", ["today1", "today2"]],
      ["yesterday", ["yesterday"]],
      ["week", ["week"]],
      ["earlier", ["old"]],
    ]);
  });
  it("lists nothing for no questions", () => {
    expect(threadDays([], now)).toEqual([]);
  });
});
