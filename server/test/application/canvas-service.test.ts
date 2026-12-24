import { describe, it, expect, beforeEach } from "vitest";
import type { ElementInput } from "@think/shared";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";

let t: number; let n: number; let services: Services;
const el = (id: string): ElementInput => ({ id, kind: "sticky", text: id, data: {} });
beforeEach(() => {
  t = 1000; n = 0;
  services = createServices(openDb(":memory:"), { now: () => t, newId: () => `s${++n}` });
  services.spaces.create("A"); services.spaces.create("B");
});

describe("CanvasService", () => {
  it("opens a hidden canvas for the owner only", () => {
    services.canvas.save("s1", { upserts: [el("e1")], deletes: [] });
    expect(services.canvas.open("owner", "s1")).toMatchObject({ space: { id: "s1" }, elements: [{ id: "e1" }] });
    expect(services.canvas.open("visitor", "s1")).toBeUndefined();
  });

  it("moves the revision on only when something was written", () => {
    const start = services.spaces.revision("owner", "s1")!;
    expect(services.canvas.save("s1", { upserts: [el("e1")], deletes: [] }).revision).toBe(start + 1);
    const refused = services.canvas.save("s1", { upserts: [el("e1")], deletes: [], base: { e1: 0 } });
    expect(refused).toMatchObject({ versions: {}, conflicts: [{ id: "e1", version: 1 }], revision: start + 1 });
  });

  it("tells the highest index a space ever held, a deleted element's too (what is added goes above it)", () => {
    const at = (id: string, index: unknown): ElementInput => ({ id, kind: "sticky", text: id, data: { index } });
    expect(services.canvas.topIndex("s1")).toBeNull();
    services.canvas.save("s1", { upserts: [at("e1", "a1"), at("e2", "a5"), at("e3", 7)], deletes: [] });
    services.canvas.save("s2", { upserts: [at("other", "b0")], deletes: [] });
    services.canvas.save("s1", { upserts: [], deletes: ["e2"] });
    expect(services.canvas.topIndex("s1")).toBe("a5");
    expect(services.canvas.topIndex("s2")).toBe("b0");
  });

  it("writes nothing when the batch names another space's element", () => {
    services.canvas.save("s2", { upserts: [el("taken")], deletes: [] });
    expect(() => services.canvas.save("s1", { upserts: [el("fresh"), el("taken")], deletes: [] })).toThrow();
    expect(services.canvas.open("owner", "s1")!.elements).toEqual([]);
  });
});
