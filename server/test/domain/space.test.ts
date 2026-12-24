import { describe, it, expect } from "vitest";
import { changeSpace, listedSpace, newSpace, spaceSeenBy } from "../../src/domain/space";
import { canSeeSpace } from "../../src/domain/viewer";

const space = newSpace("s1", "思考的藝術", 1000);

describe("Space aggregate", () => {
  it("starts with its name", () => {
    expect(space).toEqual({ id: "s1", name: "思考的藝術", createdAt: 1000, updatedAt: 1000 });
  });

  it("renaming changes the space", () => {
    expect(changeSpace(space, { name: "B" }, 2000))
      .toEqual({ changesSpace: true, space: { ...space, name: "B", updatedAt: 2000 } });
  });

  it("keeps a cover through other changes and drops it on null", () => {
    const covered = changeSpace(space, { coverFileId: "AAAA" }, 2000).space;
    expect(covered).toMatchObject({ coverFileId: "AAAA", updatedAt: 2000 });
    expect(changeSpace(covered, { name: "B" }, 3000).space).toMatchObject({ coverFileId: "AAAA" });
    expect("coverFileId" in changeSpace(covered, { coverFileId: null }, 3000).space).toBe(false);
  });

  it("moving between groups only rearranges the bookshelf", () => {
    const moved = changeSpace(space, { groupId: "g1" }, 2000);
    expect(moved).toEqual({ changesSpace: false, space: { ...space, groupId: "g1" } });
    // the edit dialog sends the unchanged name along with the group
    expect(changeSpace(space, { name: space.name, groupId: "g1" }, 2000).changesSpace).toBe(false);
    expect("groupId" in changeSpace(moved.space, { groupId: null }, 3000).space).toBe(false);
  });
});

describe("on the bookshelf", () => {
  it("is edited when the space or anything on its canvas last changed", () => {
    const space = { ...newSpace("s1", "A", 1000), updatedAt: 2000 };
    expect(listedSpace(space, 3000)).toEqual({ ...space, editedAt: 3000 });
    expect(listedSpace(space, 1500).editedAt).toBe(2000);
    expect(listedSpace(space).editedAt).toBe(2000);
  });
});

describe("viewer policy", () => {
  it("shows spaces to the owner only", () => {
    expect(canSeeSpace("owner")).toBe(true);
    expect(canSeeSpace("visitor")).toBe(false);
  });

  it("shows a visitor the space alone, without where it sits on the owner's bookshelf", () => {
    const grouped = { ...space, groupId: "g1", coverFileId: "AAAA" };
    expect(spaceSeenBy("owner", grouped)).toEqual(grouped);
    const { groupId: _, ...seen } = grouped;
    expect(spaceSeenBy("visitor", grouped)).toEqual(seen);
  });
});
