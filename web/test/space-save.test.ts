import { describe, it, expect } from "vitest";
import type { SpaceRecord } from "@think/shared";
import { saveSpaceChange } from "../src/canvas/space-save";

const before: SpaceRecord = { id: "s1", name: "原子習慣", createdAt: 0, updatedAt: 5 };
function fakeWatch() {
  const calls: string[] = [];
  return { calls, ownSaveStarted: () => calls.push("started"), noteOwnBump: () => calls.push("bump"), ownSaveFailed: () => calls.push("nothing") };
}

describe("saving the space from its canvas", () => {
  it("counts a new name or visibility as this tab's own move of the revision", async () => {
    const watch = fakeWatch();
    const saved = await saveSpaceChange(watch, before, async () => ({ ...before, name: "新名字", updatedAt: 9 }));
    expect(saved.name).toBe("新名字");
    expect(watch.calls).toEqual(["started", "bump"]);
  });

  it("moves nothing for a new group alone (the server leaves updatedAt and the revision as they were)", async () => {
    const watch = fakeWatch();
    await saveSpaceChange(watch, before, async () => ({ ...before, groupId: "g1" }));
    expect(watch.calls).toEqual(["started", "nothing"]);
  });

  it("forgets a save that failed, and still fails", async () => {
    const watch = fakeWatch();
    await expect(saveSpaceChange(watch, before, async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(watch.calls).toEqual(["started", "nothing"]);
  });
});
