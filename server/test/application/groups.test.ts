import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../../src/db/open";
import { createServices } from "../../src/services";
import { DomainError } from "../../src/domain/errors";
import type { Services } from "../../src/services";

let t: number; let n: number; let services: Services; let db: ReturnType<typeof openDb>;
beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `id${++n}` });
});

describe("space groups", () => {
  it("creates, renames and lists groups by name", () => {
    expect(services.groups.create("小說")).toEqual({ id: "id1", name: "小說", createdAt: 1000, updatedAt: 1000 });
    services.groups.create("商業");
    t = 2000;
    expect(services.groups.rename("id1", "文學")).toEqual({ id: "id1", name: "文學", createdAt: 1000, updatedAt: 2000 });
    expect(services.groups.rename("nope", "x")).toBeUndefined();
    expect(services.groups.list("owner").map((g) => g.name).sort()).toEqual(["商業", "文學"]);
  });

  it("puts a space in a group and takes it out, without touching its updated time or revision", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    const revision = services.spaces.revision("owner", "id2");
    t = 5000;
    expect(services.spaces.update("id2", { groupId: "id1" })).toMatchObject({ groupId: "id1", updatedAt: 1000 });
    expect(services.spaces.revision("owner", "id2")).toBe(revision);
    expect(services.spaces.list("owner")[0]).toMatchObject({ groupId: "id1" });
    const out = services.spaces.update("id2", { groupId: null })!;
    expect("groupId" in out).toBe(false);
    expect(out.updatedAt).toBe(1000);
  });

  it("treats unchanged fields sent along with the group as no change to the space", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    t = 5000;
    expect(services.spaces.update("id2", { groupId: "id1", name: "A" })).toMatchObject({ groupId: "id1", updatedAt: 1000 });
  });

  it("still updates the time when other fields change along with the group", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    t = 5000;
    expect(services.spaces.update("id2", { groupId: "id1", name: "B" })).toMatchObject({ groupId: "id1", updatedAt: 5000 });
  });

  it("refuses a group that does not exist or was deleted", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    expect(() => services.spaces.update("id2", { groupId: "nope" })).toThrow(DomainError);
    services.groups.delete("id1");
    expect(() => services.spaces.update("id2", { groupId: "id1" })).toThrow(DomainError);
  });

  it("deleting a group leaves its spaces ungrouped", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    services.spaces.update("id2", { groupId: "id1" });
    t = 3000;
    expect(services.groups.delete("id1")).toBe(true);
    expect(services.groups.delete("id1")).toBe(false);
    expect(services.groups.list("owner")).toEqual([]);
    expect(services.spaces.find("owner", "id2")!.groupId).toBeUndefined();
    expect(services.groups.rename("id1", "x")).toBeUndefined();
  });

});
