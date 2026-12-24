import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../../src/db/open";
import { createServices } from "../../src/services";
import type { Services } from "../../src/services";

let t: number; let n: number; let services: Services; let db: ReturnType<typeof openDb>;
beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `s${++n}` });
});

describe("spaces", () => {
  it("creates a hidden space with timestamps", () => {
    expect(services.spaces.create("思考的藝術")).toEqual(
      { id: "s1", name: "思考的藝術", createdAt: 1000, updatedAt: 1000 });
  });

  it("hides hidden spaces from visitors", () => {
    services.spaces.create("A");
    expect(services.spaces.list("visitor")).toEqual([]);
    expect(services.spaces.list("owner").map(s => s.id)).toEqual(["s1"]);
  });

  it("lists newest first", () => {
    services.spaces.create("A"); t = 2000; services.spaces.create("B");
    expect(services.spaces.list("owner").map(s => s.id)).toEqual(["s2", "s1"]);
  });

  it("updates the name", () => {
    services.spaces.create("A"); t = 1500;
    expect(services.spaces.update("s1", { name: "B" })).toMatchObject({ name: "B", updatedAt: 1500 });
    expect(services.spaces.list("visitor")).toEqual([]);
    expect(services.spaces.update("nope", { name: "x" })).toBeUndefined();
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

  it("soft-deletes", () => {
    services.spaces.create("A");
    expect(services.spaces.delete("s1")).toBe(true);
    expect(services.spaces.find("owner", "s1")).toBeUndefined();
    expect(services.spaces.list("owner")).toEqual([]);
    expect(services.spaces.delete("s1")).toBe(false);
  });
});
