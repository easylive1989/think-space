import { describe, it, expect, beforeEach } from "vitest";
import { liveElements } from "../helpers";
import { openDb } from "../../src/db/open";
import { createServices } from "../../src/services";
import { DomainError } from "../../src/domain/errors";
import type { Services } from "../../src/services";
import type { ElementInput } from "@think/shared";

let t: number; let n: number; let services: Services; let db: ReturnType<typeof openDb>;
const el = (id: string, text = "hi"): ElementInput =>
  ({ id, kind: "sticky", text, data: { x: 1, y: 2, nested: { a: [1, 2] } } });
const ids = (s: string) => liveElements(services, s).map(e => e.id).sort();

beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `s${++n}` });
  services.spaces.create("A"); services.spaces.create("B");
});

describe("saveElements", () => {
  it("creates elements at version 1 and round-trips data", () => {
    expect(services.canvas.save("s1", { upserts: [el("e1")], deletes: [] }))
      .toEqual({ savedAt: 1000, versions: { e1: 1 }, conflicts: [], revision: expect.any(Number) });
    expect(liveElements(services, "s1")).toEqual([{
      id: "e1", spaceId: "s1", kind: "sticky", text: "hi",
      data: { x: 1, y: 2, nested: { a: [1, 2] } }, version: 1, updatedAt: 1000 }]);
  });

  it("increments version on update", () => {
    services.canvas.save("s1", { upserts: [el("e1")], deletes: [] }); t = 2000;
    expect(services.canvas.save("s1", { upserts: [el("e1", "new")], deletes: [] }).versions).toEqual({ e1: 2 });
    expect(liveElements(services, "s1")[0]).toMatchObject({ text: "new", version: 2, updatedAt: 2000 });
  });

  it("soft-deletes and restores on re-upsert", () => {
    services.canvas.save("s1", { upserts: [el("e1")], deletes: [] });
    services.canvas.save("s1", { upserts: [], deletes: ["e1", "unknown"] });
    expect(ids("s1")).toEqual([]);
    expect(services.canvas.save("s1", { upserts: [el("e1")], deletes: [] }).versions).toEqual({ e1: 3 });
    expect(ids("s1")).toEqual(["e1"]);
  });

  it("rejects an id that belongs to another space and writes nothing", () => {
    services.canvas.save("s2", { upserts: [el("taken")], deletes: [] });
    let err: unknown;
    try { services.canvas.save("s1", { upserts: [el("fresh"), el("taken")], deletes: [] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(DomainError);
    expect(err).toMatchObject({ code: "element_in_other_space", elementId: "taken" });
    expect(ids("s1")).toEqual([]);
  });

  it("rejects unknown or deleted spaces", () => {
    expect(() => services.canvas.save("nope", { upserts: [el("e1")], deletes: [] }))
      .toThrowError(expect.objectContaining({ code: "space_not_found" }));
    services.spaces.delete("s2");
    expect(() => services.canvas.save("s2", { upserts: [el("e1")], deletes: [] }))
      .toThrowError(expect.objectContaining({ code: "space_not_found" }));
  });

  it("cascades space deletion to its elements", () => {
    services.canvas.save("s1", { upserts: [el("e1"), el("e2")], deletes: [] }); t = 2000;
    services.spaces.delete("s1");
    expect(db.prepare("SELECT id, deleted, version FROM elements WHERE space_id = 's1' ORDER BY id").all())
      .toEqual([{ id: "e1", deleted: 1, version: 2 }, { id: "e2", deleted: 1, version: 2 }]);
  });

  it("round-trips 50k chars of CJK and emoji exactly", () => {
    const long = ("認知偏誤🧠 **重點** 第一章\n").repeat(2500).slice(0, 50_000);
    services.canvas.save("s1", { upserts: [{ id: "md", kind: "sticky", text: long, data: { md: long } }], deletes: [] });
    const got = liveElements(services, "s1")[0]!;
    expect(got.text).toBe(long);
    expect(got.data).toEqual({ md: long });
  });
});

describe("saveElements with base versions", () => {
  const save = (batch: { upserts?: ElementInput[]; deletes?: string[]; base?: Record<string, number>; atomic?: boolean }) =>
    services.canvas.save("s1", { upserts: batch.upserts ?? [], deletes: batch.deletes ?? [], base: batch.base, atomic: batch.atomic });

  it("rejects an upsert based on an older version and keeps the newer one", () => {
    save({ upserts: [el("e1", "v1")], base: { e1: 0 } });
    save({ upserts: [el("e1", "cli")], base: { e1: 1 } });
    const res = save({ upserts: [el("e1", "stale tab")], base: { e1: 1 } });
    expect(res.conflicts).toEqual([{ id: "e1", version: 2, deleted: false }]);
    expect(res.versions).toEqual({});
    expect(liveElements(services, "s1")[0]).toMatchObject({ text: "cli", version: 2 });
  });

  it("rejects a stale upsert of an element deleted since, instead of bringing it back", () => {
    save({ upserts: [el("e1")], base: { e1: 0 } });
    save({ deletes: ["e1"], base: { e1: 1 } });
    const res = save({ upserts: [el("e1", "stale")], base: { e1: 1 } });
    expect(res.conflicts).toEqual([{ id: "e1", version: 2, deleted: true }]);
    expect(ids("s1")).toEqual([]);
  });

  it("rejects a delete based on an older version", () => {
    save({ upserts: [el("e1")], base: { e1: 0 } });
    save({ upserts: [el("e1", "edited")], base: { e1: 1 } });
    const res = save({ deletes: ["e1"], base: { e1: 1 } });
    expect(res.conflicts).toEqual([{ id: "e1", version: 2, deleted: false }]);
    expect(ids("s1")).toEqual(["e1"]);
  });

  it("writes the elements without conflicts and reports the rest", () => {
    save({ upserts: [el("e1"), el("e2")], base: { e1: 0, e2: 0 } });
    save({ upserts: [el("e1", "cli")], base: { e1: 1 } });
    const res = save({ upserts: [el("e1", "stale"), el("e2", "fine")], base: { e1: 1, e2: 1 } });
    expect(res.conflicts.map((c) => c.id)).toEqual(["e1"]);
    expect(res.versions).toEqual({ e2: 2 });
    expect(liveElements(services, "s1").find((e) => e.id === "e2")!.text).toBe("fine");
  });

  it("accepts new elements with base 0 or no entry", () => {
    const res = save({ upserts: [el("n1"), el("n2")], base: { n1: 0 } });
    expect(res.conflicts).toEqual([]);
    expect(ids("s1")).toEqual(["n1", "n2"]);
  });

  it("treats an existing element missing from base as a conflict", () => {
    save({ upserts: [el("e1")], base: { e1: 0 } });
    const res = save({ upserts: [el("e1", "blind")], base: {} });
    expect(res.conflicts).toEqual([{ id: "e1", version: 1, deleted: false }]);
  });

  it("keeps the old behaviour when a batch has no base", () => {
    save({ upserts: [el("e1")] });
    save({ upserts: [el("e1", "two")] });
    const res = save({ upserts: [el("e1", "three")] });
    expect(res.conflicts).toEqual([]);
    expect(liveElements(services, "s1")[0]).toMatchObject({ text: "three", version: 3 });
  });

  it("writes nothing from an atomic batch with a conflict", () => {
    save({ upserts: [el("x"), el("y")], base: { x: 0, y: 0 } });
    save({ upserts: [el("x", "moved by a tab")], base: { x: 1 } });
    const before = services.spaces.revision("owner", "s1");
    const res = save({ upserts: [el("x", "cli"), el("y", "cli"), el("arrow")], deletes: [], base: { x: 1, y: 1, arrow: 0 }, atomic: true });
    expect(res.conflicts).toEqual([{ id: "x", version: 2, deleted: false }]);
    expect(res.versions).toEqual({});
    expect(res.revision).toBe(before);
    expect(ids("s1")).toEqual(["x", "y"]);
    expect(liveElements(services, "s1").find((e) => e.id === "y")!.text).toBe("hi");
  });

  it("reports the new version of deleted elements", () => {
    save({ upserts: [el("e1")], base: { e1: 0 } });
    expect(save({ deletes: ["e1"], base: { e1: 1 } }).versions).toEqual({ e1: 2 });
  });
});

