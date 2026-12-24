import { describe, it, expect } from "vitest";
import { newGroup, renameGroup } from "../../src/domain/space-group";

describe("SpaceGroup aggregate", () => {
  it("is created and renamed with timestamps", () => {
    const group = newGroup("g1", "讀書", 1000);
    expect(group).toEqual({ id: "g1", name: "讀書", createdAt: 1000, updatedAt: 1000 });
    expect(renameGroup(group, "工作", 2000)).toEqual({ id: "g1", name: "工作", createdAt: 1000, updatedAt: 2000 });
  });
});
