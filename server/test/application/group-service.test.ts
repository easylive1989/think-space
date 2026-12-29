import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { DomainError } from "../../src/domain/errors";

let t: number; let n: number; let db: ReturnType<typeof openDb>; let services: Services;
beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `s${++n}` });
});

describe("GroupService", () => {
  it("shows visitors no group", () => {
    const group = services.groups.create("G");
    services.spaces.create("A");
    services.spaces.update("s2", { groupId: group.id });
    expect(services.groups.list("owner").map((g) => g.id)).toEqual(["s1"]);
    expect(services.groups.list("visitor")).toEqual([]);
  });

  it("renames, and answers missing groups with undefined", () => {
    services.groups.create("G"); t = 2000;
    expect(services.groups.rename("s1", "H")).toEqual({ id: "s1", name: "H", createdAt: 1000, updatedAt: 2000 });
    expect(services.groups.rename("nope", "H")).toBeUndefined();
  });

  it("treats unchanged fields sent along with the group as no change to the space", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    t = 5000;
    expect(services.spaces.update("s2", { groupId: "s1", name: "A" })).toMatchObject({ groupId: "s1", updatedAt: 1000 });
  });

  it("still updates the time when other fields change along with the group", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    t = 5000;
    expect(services.spaces.update("s2", { groupId: "s1", name: "B" })).toMatchObject({ groupId: "s1", updatedAt: 5000 });
  });

  it("refuses a group that does not exist or was deleted", () => {
    services.groups.create("小說");
    services.spaces.create("A");
    expect(() => services.spaces.update("s2", { groupId: "nope" })).toThrow(DomainError);
    services.groups.delete("s1");
    expect(() => services.spaces.update("s2", { groupId: "s1" })).toThrow(DomainError);
  });

  it("deleting a group ungroups its spaces without changing them", () => {
    services.groups.create("G");
    services.spaces.create("A"); services.spaces.create("B");
    services.spaces.update("s2", { groupId: "s1" }); services.spaces.update("s3", { groupId: "s1" });
    services.spaces.delete("s3");
    const revision = services.spaces.revision("owner", "s2");
    t = 2000;
    expect(services.groups.delete("s1")).toBe(true);
    expect(services.groups.delete("s1")).toBe(false);
    expect(services.spaces.find("owner", "s2")).toEqual({ id: "s2", name: "A", createdAt: 1000, updatedAt: 1000 });
    expect(services.spaces.revision("owner", "s2")).toBe(revision);
  });
});
