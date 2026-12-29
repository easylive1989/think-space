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

describe("SpaceService", () => {
  it("creates a hidden space", () => {
    expect(services.spaces.create("A")).toEqual({ id: "s1", name: "A", createdAt: 1000, updatedAt: 1000 });
  });

  it("answers any space to a visitor exactly like a missing one", () => {
    services.spaces.create("A");
    expect(services.spaces.find("visitor", "s1")).toBeUndefined();
    expect(services.spaces.find("visitor", "nope")).toBeUndefined();
    expect(services.spaces.revision("visitor", "s1")).toBeUndefined();
    expect(services.spaces.list("visitor")).toEqual([]);
    expect(services.spaces.find("owner", "s1")).toMatchObject({ id: "s1" });
  });

  it("lists newest first", () => {
    services.spaces.create("A"); t = 2000; services.spaces.create("B");
    expect(services.spaces.list("owner").map(s => s.id)).toEqual(["s2", "s1"]);
  });

  it("sets and clears a cover image", () => {
    services.spaces.create("A"); t = 1500;
    expect(services.spaces.update("s1", { coverFileId: "AAAAAAAAAAAAAAAAAAAAAA" }))
      .toMatchObject({ name: "A", coverFileId: "AAAAAAAAAAAAAAAAAAAAAA", updatedAt: 1500 });
    // other changes keep the cover
    expect(services.spaces.update("s1", { name: "B" })).toMatchObject({ coverFileId: "AAAAAAAAAAAAAAAAAAAAAA" });
    expect(services.spaces.list("owner")[0]).toMatchObject({ coverFileId: "AAAAAAAAAAAAAAAAAAAAAA" });
    const cleared = services.spaces.update("s1", { coverFileId: null })!;
    expect("coverFileId" in cleared).toBe(false);
  });

  it("bumps the revision for a real change but not for a group move", () => {
    services.spaces.create("A");
    const group = services.groups.create("G");
    const before = services.spaces.revision("owner", "s1")!;
    t = 2000;
    expect(services.spaces.update("s1", { groupId: group.id })).toMatchObject({ groupId: group.id, updatedAt: 1000 });
    expect(services.spaces.revision("owner", "s1")).toBe(before);
    expect(services.spaces.update("s1", { name: "B" })).toMatchObject({ name: "B", updatedAt: 2000 });
    expect(services.spaces.revision("owner", "s1")).toBe(before + 1);
  });

  it("lists when each space or anything on its canvas last changed, beside its own updatedAt", () => {
    services.spaces.create("A"); services.spaces.create("B");
    const edited = () => services.spaces.list("owner").map((s) => [s.id, s.updatedAt, s.editedAt]);
    expect(edited()).toEqual([["s2", 1000, 1000], ["s1", 1000, 1000]]);
    t = 2000;
    services.canvas.save("s1", { upserts: [{ id: "e1", kind: "sticky", text: "x", data: {} }], deletes: [] });
    expect(edited()).toEqual([["s2", 1000, 1000], ["s1", 1000, 2000]]);
    // taking a card away is a change too
    t = 3000;
    services.canvas.save("s1", { upserts: [], deletes: ["e1"] });
    expect(edited()).toEqual([["s2", 1000, 1000], ["s1", 1000, 3000]]);
    t = 4000;
    services.spaces.update("s2", { name: "C" });
    expect(edited()).toEqual([["s2", 4000, 4000], ["s1", 1000, 3000]]);
    // moving between groups changes neither
    t = 5000;
    services.spaces.update("s1", { groupId: services.groups.create("G").id });
    expect(edited()).toEqual([["s2", 4000, 4000], ["s1", 1000, 3000]]);
  });

  it("refuses a missing group and writes nothing", () => {
    services.spaces.create("A");
    expect(() => services.spaces.update("s1", { name: "B", groupId: "nope" })).toThrow(DomainError);
    expect(services.spaces.find("owner", "s1")).toMatchObject({ name: "A" });
    expect(services.spaces.update("nope", { name: "B" })).toBeUndefined();
  });

  it("deleting a space deletes its canvas", () => {
    services.spaces.create("A");
    services.canvas.save("s1", { upserts: [{ id: "e1", kind: "sticky", text: "x", data: {} }], deletes: [] });
    t = 2000;
    expect(services.spaces.delete("s1")).toBe(true);
    expect(services.spaces.delete("s1")).toBe(false);
    expect(db.prepare("SELECT id, deleted FROM elements").all()).toEqual([{ id: "e1", deleted: 1 }]);
  });
});
